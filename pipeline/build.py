"""Build the China strategy-map data from public downloads.

source → web/data. Pure standard library. Run: python3 -m pipeline.build
"""

from __future__ import annotations

import csv
import json
import math
import os
import statistics
from pathlib import Path

from .core.geo import (Albers, Shape, ShapeIndex, clip_polyline, lines_of,
                       rings_of, simplify)
from .core.hexgrid import HexGrid

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
WEB = ROOT / "web" / "data"

HEX_RADIUS_KM = 25.0
MARGIN_KM = 120.0
MIN_LAT = 17.0  # south of this lies the South China Sea inset, not the main map

# terrain ids
NONE, PLAIN, HILL, MOUNT, PLATEAU, HIGH, SNOW = range(7)
TERRAIN = [
    {"id": NONE, "name": "无", "color": "#2f6f92"},
    {"id": PLAIN, "name": "平原", "color": "#9cc46b"},
    {"id": HILL, "name": "丘陵", "color": "#c3b45c"},
    {"id": MOUNT, "name": "山地", "color": "#b9784b"},
    {"id": PLATEAU, "name": "高原", "color": "#dda94e"},
    {"id": HIGH, "name": "高山", "color": "#8d7186"},
    {"id": SNOW, "name": "雪山", "color": "#f4f8f6"},
]

LABEL_POS = {
    "北京市": (116.20, 40.25), "天津市": (117.45, 39.20), "河北省": (115.15, 38.55),
    "山西省": (112.30, 37.45), "内蒙古自治区": (112.00, 43.60), "辽宁省": (122.60, 41.60),
    "吉林省": (126.10, 43.60), "黑龙江省": (127.60, 47.60), "上海市": (121.55, 31.15),
    "江苏省": (119.40, 33.40), "浙江省": (120.25, 29.15), "安徽省": (117.20, 31.80),
    "福建省": (118.15, 26.05), "江西省": (115.70, 27.60), "山东省": (118.10, 36.30),
    "河南省": (113.40, 33.75), "湖北省": (112.30, 30.90), "湖南省": (111.70, 27.55),
    "广东省": (113.60, 23.60), "广西壮族自治区": (108.80, 23.80), "海南省": (109.75, 19.20),
    "重庆市": (107.90, 29.70), "四川省": (102.50, 30.50), "贵州省": (106.60, 26.80),
    "云南省": (101.50, 25.05), "西藏自治区": (88.00, 31.50), "陕西省": (108.90, 34.30),
    "甘肃省": (100.50, 38.30), "青海省": (95.80, 35.60), "宁夏回族自治区": (106.20, 37.30),
    "新疆维吾尔自治区": (85.00, 41.50), "台湾省": (120.95, 23.70),
    "香港特别行政区": (114.15, 22.35), "澳门特别行政区": (113.55, 22.15),
}

# 省会（首府）所在城市，按省级代码索引；直辖市即本市，港澳为特别行政区
CAPITALS = {
    "11": "北京", "12": "天津", "13": "石家庄", "14": "太原", "15": "呼和浩特",
    "21": "沈阳", "22": "长春", "23": "哈尔滨", "31": "上海", "32": "南京",
    "33": "杭州", "34": "合肥", "35": "福州", "36": "南昌", "37": "济南",
    "41": "郑州", "42": "武汉", "43": "长沙", "44": "广州", "45": "南宁",
    "46": "海口", "50": "重庆", "51": "成都", "52": "贵阳", "53": "昆明",
    "54": "拉萨", "61": "西安", "62": "兰州", "63": "西宁", "64": "银川",
    "65": "乌鲁木齐", "71": "台北", "81": "香港", "82": "澳门",
}


class Projection:
    def __init__(self, albers: Albers, min_x: float, max_y: float, margin: float = MARGIN_KM):
        self.albers = albers
        self.min_x = min_x
        self.max_y = max_y
        self.margin = margin

    def __call__(self, lon, lat):
        x, y = self.albers(lon, lat)
        return x - self.min_x + self.margin, self.max_y - y + self.margin

    def inverse(self, mx, my):
        return self.albers.inverse(mx + self.min_x - self.margin, self.max_y + self.margin - my)


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def read_etopo():
    grid = {}
    with open(RAW / "etopo" / "etopo_cn.csv", newline="") as f:
        rows = csv.reader(f)
        next(rows), next(rows)
        for lat, lon, alt in rows:
            if alt == "NaN":
                continue
            grid[(round(float(lat), 1), round(float(lon), 1))] = float(alt)
    lats = sorted({k[0] for k in grid})
    lons = sorted({k[1] for k in grid})
    return grid, lats, lons


def elev_at(grid, lats, lons, lon, lat):
    if not (lats[0] <= lat <= lats[-1] and lons[0] <= lon <= lons[-1]):
        return None
    keys = (round(lat, 1), round(lon, 1))
    v = grid.get(keys)
    if v is not None:
        return v
    # nearest rounded cell within one half-step
    best = None
    for dla in (-0.1, 0.0, 0.1):
        for dlo in (-0.1, 0.0, 0.1):
            k = (round(lat + dla, 1), round(lon + dlo, 1))
            if k in grid:
                d = (k[0] - lat) ** 2 + (k[1] - lon) ** 2
                if best is None or d < best[0]:
                    best = (d, grid[k])
    return best[1] if best else None


def classify(mean, std):
    if mean >= 5200 or (mean >= 4600 and std >= 650):
        return SNOW
    if mean >= 2000 and std < 300:
        return PLATEAU
    if (mean >= 2400 and std >= 300) or mean >= 3600:
        return HIGH
    if std >= 200 or mean >= 900:
        return MOUNT
    if std >= 55 or mean >= 250:
        return HILL
    return PLAIN


def centroid(ring):
    a = cx = cy = 0.0
    for i in range(len(ring) - 1):
        x0, y0 = ring[i]
        x1, y1 = ring[i + 1]
        cross = x0 * y1 - x1 * y0
        a += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if abs(a) < 1e-9:
        xs = [p[0] for p in ring]
        ys = [p[1] for p in ring]
        return sum(xs) / len(xs), sum(ys) / len(ys)
    return cx / (3 * a), cy / (3 * a)


def main():
    WEB.mkdir(parents=True, exist_ok=True)
    owei = load_json(RAW / "owei" / "2025.json")
    nation25 = owei["nation"]

    # ---------- boundaries ----------
    country = load_json(RAW / "datav" / "100000_full.json")
    prov_feats = []
    for f in country["features"]:
        ad = str(f["properties"].get("adcode", ""))
        if ad.isdigit() and len(ad) == 6 and int(ad) < 900000:
            prov_feats.append(f)
    jd_feat = next((f for f in country["features"] if f["properties"].get("adcode") == "100000_JD"), None)

    all_pts = []
    for f in prov_feats:
        for ring in rings_of(f["geometry"]):
            all_pts.extend(p for p in ring if p[1] >= MIN_LAT)

    albers = Albers()
    xs, ys = [], []
    for lon, lat in all_pts:
        x, y = albers(lon, lat)
        xs.append(x)
        ys.append(y)
    proj = Projection(albers, min(xs), max(ys))
    width = max(xs) - min(xs) + 2 * MARGIN_KM
    height = max(ys) - min(ys) + 2 * MARGIN_KM
    grid = HexGrid.covering(width, height, HEX_RADIUS_KM)
    ncell = grid.size
    print(f"map {width:.0f} x {height:.0f} km, grid {grid.cols} x {grid.rows} = {ncell}")

    # province shapes
    provinces = []
    prov_shapes = []
    for f in prov_feats:
        p = f["properties"]
        rings = [r for r in rings_of(f["geometry"]) if any(pt[1] >= MIN_LAT for pt in r)]
        proj_rings = [[proj(lon, lat) for lon, lat in r] for r in rings]
        shapes = [Shape(proj_rings)] if proj_rings else []
        provinces.append({
            "code": str(p["adcode"])[:2],
            "adcode": p["adcode"],
            "name": p["name"],
            "short": p["name"].replace("省", "").replace("市", "").replace("自治区", "")
                     .replace("壮族", "").replace("回族", "").replace("维吾尔", "")
                     .replace("特别行政区", ""),
            "kind": p.get("level", ""),
        })
        prov_shapes.append(Shape(proj_rings))

    prov_index = ShapeIndex(prov_shapes, 120.0)

    # city shapes from each province's _full.json
    chinaciv = load_json(RAW / "chinaciv" / "cities.json")
    city_by_id = {c["id"]: c for c in chinaciv}
    city_feats = {}
    for prov in provinces:
        if prov["adcode"] >= 900000:
            continue
        fp = RAW / "datav" / f"{prov['adcode']}_full.json"
        if not fp.exists():
            continue
        for f in load_json(fp)["features"]:
            p = f["properties"]
            code = str(p.get("adcode", ""))
            if code in city_by_id:
                city_feats.setdefault(code, []).append((p, f["geometry"]))

    MUNIS = ("110000", "120000", "310000", "500000", "810000", "820000")
    # DataV 直辖市/特区 files list districts, not the city itself; use the province polygon.
    prov_geom_by_adcode = {str(f["properties"]["adcode"]): f["geometry"] for f in prov_feats}
    TW_LL = {"台北": (121.56, 25.03), "新北": (121.46, 25.01), "桃园": (121.30, 24.99),
             "台中": (120.68, 24.14), "台南": (120.21, 22.99), "高雄": (120.31, 22.63)}

    city_rings = {}
    for cid in city_by_id:
        if cid in city_feats:
            rings = []
            for p, geom in city_feats[cid]:
                rings.extend(rings_of(geom))
            city_rings[cid] = [[proj(lon, lat) for lon, lat in r] for r in rings]
        elif cid in MUNIS and cid in prov_geom_by_adcode:
            city_rings[cid] = [[proj(lon, lat) for lon, lat in r]
                               for r in rings_of(prov_geom_by_adcode[cid])
                               if any(pt[1] >= MIN_LAT for pt in r)]
        elif cid.startswith("71"):
            city_rings[cid] = []  # placed by nearest centre below
    city_ids = list(city_rings)
    city_shapes = [Shape(city_rings[cid]) for cid in city_ids]
    city_index = ShapeIndex(city_shapes, 60.0)
    print("cities with records:", len(city_ids), "of", len(city_by_id))

    # ---------- neighbours, rivers, lakes ----------
    bbox_lon = (70, 136)
    bbox_lat = (15, 56)

    countries = []
    ne = load_json(RAW / "ne" / "ne_10m_admin_0_countries.geojson")
    for f in ne["features"]:
        name = f["properties"].get("ADMIN") or f["properties"].get("NAME")
        if name in ("China", "Taiwan"):
            continue
        rings = []
        for r in rings_of(f["geometry"]):
            if not (bbox_lon[0] - 2 <= min(p[0] for p in r) <= bbox_lon[1] + 2):
                continue
            if max(p[1] for p in r) < bbox_lat[0] or min(p[1] for p in r) > bbox_lat[1]:
                continue
            pr = [proj(lon, lat) for lon, lat in r]
            pr = simplify(pr, 8.0)
            pieces = clip_polyline(pr + [pr[0]], width, height)
            rings.extend(pieces)
        if rings:
            countries.append({"name": name, "rings": [[[round(x, 1), round(y, 1)] for x, y in r] for r in rings]})

    rivers = []
    ne = load_json(RAW / "ne" / "ne_10m_rivers_lake_centerlines.geojson")
    for f in ne["features"]:
        p = f["properties"]
        if (p.get("scalerank") or 10) > 5:
            continue
        for line in lines_of(f["geometry"]):
            line = [q for q in line if bbox_lon[0] <= q[0] <= bbox_lon[1] and bbox_lat[0] <= q[1] <= bbox_lat[1]]
            if len(line) < 2:
                continue
            pr = simplify([proj(lon, lat) for lon, lat in line], 4.0)
            for piece in clip_polyline(pr, width, height):
                rivers.append({
                    "name": p.get("name") or "",
                    "rank": p.get("scalerank"),
                    "w": 2.0 if (p.get("scalerank") or 9) <= 2 else 1.2,
                    "pts": [[round(x, 1), round(y, 1)] for x, y in piece],
                })
    print("rivers:", len(rivers))

    lakes = []
    ne = load_json(RAW / "ne" / "ne_10m_lakes.geojson")
    cand = []
    for f in ne["features"]:
        rings = rings_of(f["geometry"])
        if not rings:
            continue
        pts = [q for r in rings for q in r]
        if max(q[1] for q in pts) < 17 or min(q[1] for q in pts) > 54:
            continue
        if max(q[0] for q in pts) < 72 or min(q[0] for q in pts) > 136:
            continue
        prings = [[proj(lon, lat) for lon, lat in r] for r in rings]
        area = Shape(prings).area_km2
        cand.append((area, f["properties"].get("name") or "", prings))
    cand.sort(key=lambda t: -t[0])
    for area, name, prings in cand[:24]:
        if area < 200:
            continue
        lakes.append({
            "name": name,
            "area": round(area),
            "rings": [[[round(x, 1), round(y, 1)] for x, y in simplify(r, 1.5)] for r in prings],
        })
    print("lakes:", len(lakes))

    # ---------- cells ----------
    etopo, lats, lons = read_etopo()
    terrain = [NONE] * ncell
    elev = [0] * ncell
    shade = [255] * ncell
    owner = [-1] * ncell          # province index, -1 outside
    city_cell = [-1] * ncell      # index into city_ids
    water = [1] * ncell           # 1 sea, 0 land, 2 lake

    lake_shapes = [Shape([[proj(lon, lat) for lon, lat in r] for r in
                          rings_of(f["geometry"])]) for f in
                   load_json(RAW / "ne" / "ne_10m_lakes.geojson")["features"]]
    lake_index = ShapeIndex(lake_shapes, 80.0)

    sample_offsets = [(0, 0)]
    for k in range(6):
        a = math.radians(60 * k)
        sample_offsets.append((0.52 * HEX_RADIUS_KM * math.cos(a), 0.52 * HEX_RADIUS_KM * math.sin(a)))
    for k in range(12):
        a = math.radians(30 * k + 15)
        sample_offsets.append((0.84 * HEX_RADIUS_KM * math.cos(a), 0.84 * HEX_RADIUS_KM * math.sin(a)))

    land_count = 0
    for idx in range(ncell):
        col, row = grid.col_row(idx)
        x, y = grid.center(col, row)
        pi = prov_index.locate(x, y)
        if pi < 0:
            continue
        water[idx] = 2 if lake_index.locate(x, y) >= 0 else 0
        owner[idx] = pi
        ci = city_index.locate(x, y)
        if ci >= 0:
            city_cell[idx] = ci
        if water[idx] == 0:
            land_count += 1
            vals = []
            for dx, dy in sample_offsets:
                lon, lat = proj.inverse(x + dx, y + dy)
                v = elev_at(etopo, lats, lons, lon, lat)
                if v is not None and v > -100:
                    vals.append(v)
            if not vals:
                vals = [0.0]
            m = statistics.fmean(vals)
            s = statistics.pstdev(vals) if len(vals) > 1 else 0.0
            elev[idx] = round(m)
            terrain[idx] = classify(m, s)
    print("land hexes:", land_count)
    import collections
    print("terrain:", collections.Counter(terrain).most_common())

    # hillshade: least-squares plane through the six neighbours, light from the north-west
    for idx in range(ncell):
        if terrain[idx] == NONE:
            shade[idx] = 200
            continue
        x, y = grid.center(*grid.col_row(idx))
        sx = sy = sxx = syy = 0.0
        for nb in grid.neighbours(idx):
            if terrain[nb] == NONE:
                continue
            nx, ny = grid.center(*grid.col_row(nb))
            dx, dy, dz = nx - x, ny - y, elev[nb] - elev[idx]
            sx += dx * dz
            sy += dy * dz
            sxx += dx * dx
            syy += dy * dy
        gx = sx / sxx if sxx else 0.0
        gy = sy / syy if syy else 0.0
        light = -0.5 * gx - 0.5 * gy          # light vector points to the NW
        shade[idx] = round(255 * max(0.66, min(1.24, 1 + 0.30 * math.tanh(light * 0.02))))

    # Taiwan: no municipal polygons available; give each hex to the nearest of the six centres
    tw_points = []
    tw_idx = next((i for i, p in enumerate(provinces) if p["code"] == "71"), -1)
    for c in city_by_id.values():
        if c["id"].startswith("71") and c["name"] in TW_LL:
            tw_points.append((city_ids.index(c["id"]), proj(*TW_LL[c["name"]])))
    if tw_points and tw_idx >= 0:
        for idx in range(ncell):
            if owner[idx] != tw_idx or water[idx] != 0:
                continue
            x, y = grid.center(*grid.col_row(idx))
            city_cell[idx] = min(tw_points, key=lambda t: (t[1][0] - x) ** 2 + (t[1][1] - y) ** 2)[0]

    # ---------- city records ----------
    states = {s["fips"]: s for s in load_json(RAW / "chinaciv" / "states.json")}
    city_out = []
    foot = {cid: [] for cid in city_ids}

    for idx in range(ncell):
        ci = city_cell[idx]
        if ci < 0:
            continue
        cid = city_ids[ci]
        if water[idx] == 0:
            foot[cid].append(idx)

    city_area = {cid: (round(Shape(city_rings[cid]).area_km2) if city_rings[cid] else None)
                 for cid in city_ids}
    prov_gdp = {p["code"]: (owei["provinces"].get(p["code"]) or {}).get("gdp") for p in provinces}

    for cid in city_ids:
        c = city_by_id[cid]
        prov_code = c["states"][0] if c.get("states") else cid[:2]
        prov = next((p for p in provinces if p["code"] == prov_code), None)
        if prov is None:
            continue
        # location: DataV centre for the city, else province centre
        lon = lat = None
        if cid in city_feats:
            lon, lat = city_feats[cid][0][0].get("center") or (None, None)
        if lon is None and c["name"] in TW_LL:
            lon, lat = TW_LL[c["name"]]
        if lon is None:
            lon, lat = LABEL_POS.get(prov["name"], (None, None))
        if lon is None:
            continue
        x, y = proj(lon, lat)
        cells = foot.get(cid, [])
        terr = {}
        for k in cells:
            t = terrain[k]
            terr[str(t)] = terr.get(str(t), 0) + 1

        pop = c.get("population")
        pop_year = c.get("population_year")
        if pop is None and c.get("pop_census_2020"):
            pop, pop_year = c["pop_census_2020"], 2020
        w25 = owei["cities"].get(cid) or {}
        # 直辖市实行市—省同一套口径，人口用 2025 年末
        if cid in MUNIS and w25.get("pop2025"):
            pop, pop_year = w25["pop2025"], 2025
        gdp = round(w25["gdp"]) if w25.get("gdp") is not None else None
        growth = w25.get("gdpGrowthNominal")
        area_km2 = city_area.get(cid)
        per_capita = None
        per_capita_pop_year = None
        if gdp and w25.get("perCapita") and cid in MUNIS:
            per_capita, per_capita_pop_year = round(w25["perCapita"]), 2025
        elif gdp and pop:
            per_capita, per_capita_pop_year = round(gdp / pop), pop_year
        density = round(pop / area_km2, 1) if pop and area_km2 else None
        share = (gdp / prov_gdp[prov["code"]]) if gdp and prov_gdp.get(prov["code"]) else None

        city_out.append({
            "id": cid, "name": c["name"], "full": c["full"], "kind": c["kind"],
            "kindLabel": c.get("kind_label"), "province": prov["code"], "provinceName": prov["name"],
            "x": round(x, 1), "y": round(y, 1),
            "cell": grid.cell_at(x, y),
            "pop2020": c.get("pop_census_2020"),
            "pop": pop, "popYear": pop_year,
            "gdp": gdp, "gdpYear": 2025 if gdp else None,
            "gdpPrev": c.get("gdp"), "gdpPrevYear": c.get("gdp_year"),
            "growthPct": round(growth * 100, 1) if growth is not None else None,
            "income": w25.get("income"), "incomeYear": 2025 if w25.get("income") else None,
            "perCapita": per_capita, "perCapitaPopYear": per_capita_pop_year,
            "density": density,
            "provinceShare": round(share, 4) if share is not None else None,
            "industry": c.get("gdp_by_industry"),
            "industryYear": c.get("gdp_year"),
            "hexes": len(cells),
            "area": round(len(cells) * 1.5 * math.sqrt(3) * HEX_RADIUS_KM ** 2),
            "areaKm2": area_km2,
            "terrain": terr,
        })

    gdp_vals = sorted([c["gdp"] for c in city_out if c.get("gdp")], reverse=True)
    inc_vals = sorted([c["income"] for c in city_out if c.get("income")], reverse=True)
    pc_vals = sorted([c["perCapita"] for c in city_out if c.get("perCapita")], reverse=True)
    den_vals = sorted([c["density"] for c in city_out if c.get("density")], reverse=True)
    for c in city_out:
        c["rankGdp"] = gdp_vals.index(c["gdp"]) + 1 if c.get("gdp") else None
        c["rankIncome"] = inc_vals.index(c["income"]) + 1 if c.get("income") else None
        c["rankPerCapita"] = pc_vals.index(c["perCapita"]) + 1 if c.get("perCapita") else None
        c["rankDensity"] = den_vals.index(c["density"]) + 1 if c.get("density") else None

    # 地图旗标优先级：省会（首府）与省内 GDP 第一的城市
    for c in city_out:
        c["capital"] = CAPITALS.get(c["province"]) == c["name"]
    best_gdp = {}
    for c in city_out:
        if c.get("gdp") and (c["province"] not in best_gdp or c["gdp"] > best_gdp[c["province"]][1]):
            best_gdp[c["province"]] = (c["id"], c["gdp"])
    for c in city_out:
        top = best_gdp.get(c["province"])
        c["provinceTop"] = bool(c.get("gdp") and top and top[0] == c["id"])

    # peers: nearest five by GDP
    city_out.sort(key=lambda c: -(c.get("gdp") or 0))
    for c in city_out:
        if not c.get("gdp"):
            c["peers"] = []
            continue
        near = sorted((o for o in city_out if o.get("gdp") and o["id"] != c["id"]),
                      key=lambda o: abs(math.log(o["gdp"] / c["gdp"])))[:5]
        c["peers"] = [o["id"] for o in near]

    # ---------- provinces out ----------
    import collections
    city_count = collections.Counter(c["province"] for c in city_out)
    prov_out = []
    for pi, p in enumerate(provinces):
        s = states.get(p["code"], {})
        w25 = owei["provinces"].get(p["code"], {})
        label = LABEL_POS.get(p["name"])
        lx, ly = proj(*label) if label else (None, None)
        hexes = sum(1 for i in range(ncell) if owner[i] >= 0 and provinces[owner[i]]["code"] == p["code"])
        terr = {}
        for idx in range(ncell):
            if owner[idx] == pi and terrain[idx] > 0:
                t = str(terrain[idx])
                terr[t] = terr.get(t, 0) + 1
        gdp = round(w25["gdp"]) if w25.get("gdp") is not None else None
        pop = w25.get("pop") or s.get("population")
        pop_year = 2025 if w25.get("pop") else s.get("population_year")
        per_capita = w25.get("perCapita")
        if per_capita is None and gdp and pop:
            per_capita = round(gdp / pop)
        area_km2 = round(prov_shapes[pi].area_km2) if prov_shapes[pi].area_km2 else None
        prov_out.append({
            "code": p["code"], "name": p["name"], "short": p["short"],
            "gdp": gdp, "gdpYear": 2025 if gdp else None,
            "gdpPrev": s.get("gdp"), "gdpPrevYear": s.get("gdp_year"),
            "growthPct": round(w25["gdpGrowthNominal"] * 100, 1) if w25.get("gdpGrowthNominal") is not None else None,
            "gdpRank": w25.get("gdpRank"),
            "pop": pop, "popYear": pop_year,
            "pop2020": s.get("pop_census_2020"),
            "popRank": w25.get("popRank"),
            "perCapita": per_capita, "perCapitaRank": w25.get("perCapitaRank"),
            "urbanization": w25.get("urbanization"),
            "urbanizationPct": round(w25["urbanization"] * 100, 1) if w25.get("urbanization") is not None else None,
            "urbanIncome": w25.get("urbanIncome"),
            "ruralIncome": w25.get("ruralIncome"),
            "fiscalRevenue": round(w25["fiscalRevenue"]) if w25.get("fiscalRevenue") is not None else None,
            "shareNation": round(gdp / nation25["gdp"], 4) if gdp else None,
            "industry": s.get("gdp_by_industry"),
            "industryYear": s.get("gdp_year"),
            "land": s.get("land"), "energy": s.get("energy"),
            "areaKm2": area_km2,
            "density": round(pop / area_km2, 1) if pop and area_km2 else None,
            "cityCount": city_count.get(p["code"], 0),
            "terrain": terr,
            "hexes": hexes,
            "label": {"x": round(lx, 1), "y": round(ly, 1)} if lx is not None else None,
        })

    # ---------- inset (South China Sea) ----------
    inset_w, inset_h = 150.0, 205.0
    scs_lon, scs_lat = (105.0, 124.0), (2.0, 24.0)
    ix = [albers(lon, lat) for lon, lat in [(scs_lon[0], scs_lat[0]), (scs_lon[0], scs_lat[1]),
                                            (scs_lon[1], scs_lat[0]), (scs_lon[1], scs_lat[1])]]
    ix0, ix1 = min(v[0] for v in ix), max(v[0] for v in ix)
    iy0, iy1 = min(v[1] for v in ix), max(v[1] for v in ix)
    s = min(inset_w / (ix1 - ix0), inset_h / (iy1 - iy0))

    def iproj(lon, lat):
        x, y = albers(lon, lat)
        return (x - ix0) * s + (inset_w - (ix1 - ix0) * s) / 2, (iy1 - y) * s + (inset_h - (iy1 - iy0) * s) / 2

    inset_lines = []
    if jd_feat:
        # DataV 把九段线画成一串细长的小多边形，不是 LineString
        for ring in rings_of(jd_feat["geometry"]):
            pts = [iproj(lon, lat) for lon, lat in ring]
            if len(pts) >= 2:
                inset_lines.append([[round(x, 1), round(y, 1)] for x, y in pts])
    inset_land = []
    for f in prov_feats:
        rings = rings_of(f["geometry"])
        for r in rings:
            if max(p[1] for p in r) < 2 or min(p[1] for p in r) > 24:
                continue
            pts = [iproj(lon, lat) for lon, lat in r]
            inset_land.append([[round(x, 1), round(y, 1)] for x, y in pts])

    # ---------- write ----------
    for c in city_out:
        ind = c.get("industry") or {}
        g = c.get("gdp")
        c["_ind2share"] = round(100 * ind["secondary"] / g, 1) if ind.get("secondary") and g else None
        c["_ind1share"] = round(100 * ind["primary"] / g, 1) if ind.get("primary") and g else None

    world = {
        "grid": {"radius": HEX_RADIUS_KM, "cols": grid.cols, "rows": grid.rows},
        "projection": {"min_x": proj.min_x, "max_y": proj.max_y, "margin": proj.margin},
        "width": round(width, 1), "height": round(height, 1),
        "terrain": terrain, "elev": elev, "shade": shade,
        "owner": owner, "city": city_cell, "water": water,
        "terrainTable": TERRAIN,
        "countries": countries, "rivers": rivers, "lakes": lakes,
        "provinces": prov_out,
        "inset": {"width": inset_w, "height": inset_h, "lines": inset_lines, "land": inset_land},
    }
    world["cityIds"] = city_ids
    world["cityIndex"] = {cid: i for i, cid in enumerate(city_ids)}
    write(WEB / "world.json", world)

    write(WEB / "cities.json", {"year": 2025, "cities": city_out})
    write(WEB / "provinces.json", {"provinces": prov_out})

    nation = {
        "name": "中华人民共和国", "en": "China",
        "gdp": nation25["gdp"], "gdpYear": nation25["gdpYear"],
        "gdpGrowth": nation25["gdpGrowth"],
        "population": nation25["pop"], "populationYear": nation25["popYear"],
        "urbanPopulation": nation25["urbanPop"], "urbanization": nation25["urbanization"],
        "perCapita": nation25["perCapita"],
        "income": nation25["income"], "urbanIncome": nation25["urbanIncome"],
        "ruralIncome": nation25["ruralIncome"], "rdShare": nation25["rdShare"],
        "industry": nation25["industry"],
        "area": 9600000, "provinces": 34,
    }
    write(WEB / "nation.json", nation)

    # lenses
    lenses = [
        {"id": "gdp", "name": "经济总量", "unit": "亿元", "field": "gdp", "scale": 1e8, "format": "yi",
         "rule": "2025 年地区生产总值（初步核算），人民币。336/344 个城市有数据；港澳台未收录 2025 年数据，不上色。",
         "source": "各市 2025 年统计公报；鸥维数据汇编"},
        {"id": "percapita", "name": "人均 GDP", "unit": "元", "field": "perCapita", "scale": 1, "format": "yuan",
         "rule": "2025 年 GDP ÷ 最近一年常住人口。直辖市人口为 2025 年末，其余城市多为 2023 年末，属估算值。",
         "source": "同上；第七次全国人口普查"},
        {"id": "growth", "name": "名义增速", "unit": "%", "field": "growthPct", "scale": 1, "format": "pct",
         "rule": "2025 年 GDP 现价同比，未扣除价格因素。与官方公布的不变价增速不同。",
         "source": "各市 2025 年统计公报；鸥维数据汇编"},
        {"id": "income", "name": "城镇居民收入", "unit": "元", "field": "income", "scale": 1, "format": "yuan",
         "rule": "2025 年城镇居民人均可支配收入。323/344 个城市有数据。",
         "source": "各市 2025 年统计公报；鸥维数据汇编"},
        {"id": "pop", "name": "常住人口", "unit": "万人", "field": "pop", "scale": 1e4, "format": "wan",
         "rule": "直辖市为 2025 年末；其他城市为 2023 年末，缺失时用 2020 年第七次全国人口普查数据。年份混用，读图时注意。",
         "source": "各市统计公报；国家统计局"},
        {"id": "provgdp", "name": "省份经济", "unit": "亿元", "field": "gdp", "scale": 1e8, "format": "yi",
         "kind": "province",
         "rule": "2025 年省级地区生产总值（初步核算），31 个省级行政区有数据；港澳台未收录。",
         "source": "各省 2025 年统计公报；鸥维数据汇编"},
        {"id": "provurban", "name": "省份城镇化", "unit": "%", "field": "urbanizationPct", "scale": 1, "format": "pct",
         "kind": "province",
         "rule": "2025 年末常住人口城镇化率，31 个省级行政区有数据。",
         "source": "各省 2025 年统计公报"},
        {"id": "provfiscal", "name": "省份财政收入", "unit": "亿元", "field": "fiscalRevenue", "scale": 1e8, "format": "yi",
         "kind": "province",
         "rule": "2025 年一般公共预算收入，31 个省级行政区有数据。",
         "source": "各省 2025 年预算执行情况"},
    ]
    write(WEB / "lenses.json", lenses)

    sources = [
        {"id": "datav", "title": "DataV.GeoAtlas 行政区划边界", "publisher": "阿里云 DataV（源自高德开放平台，依据标准地图）",
         "url": "https://geo.datav.aliyun.com/areas_v3/bound/", "license": "仅供学习使用",
         "used": "省级、地级边界与城市驻地坐标", "year": "2026 取样"},
        {"id": "etopo", "title": "ETOPO1 全球高程模型", "publisher": "NOAA National Centers for Environmental Information",
         "url": "https://www.ncei.noaa.gov/products/etopo-global-relief-model", "license": "公有领域",
         "used": "地形起伏、山地与高原分类、山体阴影", "year": "2026 取样"},
        {"id": "ne", "title": "Natural Earth 1:10m", "publisher": "Natural Earth",
         "url": "https://www.naturalearthdata.com/", "license": "公有领域",
         "used": "邻国轮廓、主要河流、湖泊", "year": "2025"},
        {"id": "census", "title": "第七次全国人口普查分县资料", "publisher": "国务院人口普查办公室、国家统计局",
         "url": "https://www.stats.gov.cn/sj/pcsj/rkpc/7rp/", "license": "政府公开信息",
         "used": "各市 2020 年常住人口", "year": "2020"},
        {"id": "owei", "title": "鸥维数据 2025 年城市与省份排行榜", "publisher": "鸥维数据（西北大学西部发展研究中心大数据研究院）",
         "url": "https://www.oweidata.com/rank/gdp/city", "license": "公开网页，仅供学习研究",
         "used": "2025 年城市 GDP、名义增速、城镇居民收入；2025 年省级 GDP、人口、人均 GDP、城镇化率、城乡收入、一般公共预算收入",
         "year": "2025", "note": "第三方汇编，数字逐项标注来源年份；关键城市已对照官方统计公报抽查，未逐市核验"},
        {"id": "bulletin25", "title": "各市 2025 年国民经济和社会发展统计公报", "publisher": "各市统计局",
         "url": "各市人民政府网站", "license": "政府公开信息",
         "used": "邢台、三亚、儋州、和田、阿里等鸥维榜单未收录城市的 2025 年 GDP",
         "year": "2025", "note": "这五市直接取自官方公报或政府网站"},
        {"id": "bulletin", "title": "各市 2023 年国民经济和社会发展统计公报", "publisher": "各市统计局",
         "url": "各市人民政府网站", "license": "政府公开信息",
         "used": "三次产业增加值（面板仍标注 2023 年）、2023 年常住人口",
         "year": "2023", "note": "城市级数据经 chinaciv（MIT）整理，逐市可回溯公报"},
        {"id": "nbs", "title": "中华人民共和国 2025 年国民经济和社会发展统计公报", "publisher": "国家统计局",
         "url": "https://www.stats.gov.cn/sj/zxfb/202602/t20260228_1962662.html",
         "license": "政府公开信息", "used": "全国 GDP、人口、人均 GDP、城镇化率、居民收入、R&D 强度", "year": "2025"},
    ]
    write(WEB / "sources.json", sources)
    print("wrote", WEB)


def write(path, obj):
    tmp = str(path) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


if __name__ == "__main__":
    main()
