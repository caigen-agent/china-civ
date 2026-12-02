"""Dependency-free geometry: Albers equal-area projection, polygons, clipping.

Map space is "map km": an Albers equal-area projection of China, shifted so
(0, 0) is the top-left of the map rectangle and y points down (screen style).
The browser uses exactly the same space.
"""

from __future__ import annotations

import json
import math
from collections import defaultdict
from typing import Iterable

R_EARTH_KM = 6371.0088


class Albers:
    """Spherical Albers equal-area conic. Defaults are a China-wide cone."""

    def __init__(self, lat1=25.0, lat2=47.0, lat0=36.0, lon0=105.0):
        p1, p2, p0 = map(math.radians, (lat1, lat2, lat0))
        self.lon0 = math.radians(lon0)
        self.n = (math.sin(p1) + math.sin(p2)) / 2
        self.c = math.cos(p1) ** 2 + 2 * self.n * math.sin(p1)
        self.rho0 = R_EARTH_KM * math.sqrt(self.c - 2 * self.n * math.sin(p0)) / self.n

    def __call__(self, lon: float, lat: float) -> tuple[float, float]:
        rho = R_EARTH_KM * math.sqrt(self.c - 2 * self.n * math.sin(math.radians(lat))) / self.n
        theta = self.n * (math.radians(lon) - self.lon0)
        return rho * math.sin(theta), self.rho0 - rho * math.cos(theta)

    def inverse(self, x: float, y: float) -> tuple[float, float]:
        dy = self.rho0 - y
        rho = math.hypot(x, dy)
        theta = math.atan2(x, dy)
        s = (self.c - (rho * self.n / R_EARTH_KM) ** 2) / (2 * self.n)
        return math.degrees(self.lon0 + theta / self.n), math.degrees(math.asin(max(-1.0, min(1.0, s))))


def rings_of(geom: dict) -> list[list[tuple[float, float]]]:
    """All rings of a GeoJSON Polygon/MultiPolygon, rounded to 5 decimals."""
    t, c = geom.get("type"), geom.get("coordinates")
    if t == "Polygon":
        polys = [c]
    elif t == "MultiPolygon":
        polys = c
    else:
        return []
    return [[(round(p[0], 5), round(p[1], 5)) for p in ring] for poly in polys for ring in poly]


def lines_of(geom: dict) -> list[list[tuple[float, float]]]:
    t, c = geom.get("type"), geom.get("coordinates")
    if t == "LineString":
        lines = [c]
    elif t == "MultiLineString":
        lines = c
    else:
        return []
    return [[(round(p[0], 5), round(p[1], 5)) for p in line] for line in lines]


def ring_contains(ring, x, y) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


class Shape:
    """A (multi)polygon as a bag of rings; even-odd rule handles holes."""

    def __init__(self, rings: Iterable[list[tuple[float, float]]]):
        self.rings = [r for r in rings if len(r) >= 3]
        xs = [p[0] for r in self.rings for p in r] or [0.0]
        ys = [p[1] for r in self.rings for p in r] or [0.0]
        self.bbox = (min(xs), min(ys), max(xs), max(ys))

    def contains(self, x, y) -> bool:
        x0, y0, x1, y1 = self.bbox
        if x < x0 or x > x1 or y < y0 or y > y1:
            return False
        inside = False
        for r in self.rings:
            if ring_contains(r, x, y):
                inside = not inside
        return inside

    @property
    def area_km2(self) -> float:
        """Planar ring area in km² (Albers is equal-area, so this is real area)."""
        a = 0.0
        for r in self.rings:
            s = 0.0
            for i in range(len(r) - 1):
                s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]
            a += abs(s) / 2
        return a


class ShapeIndex:
    """Bucket shapes by coarse grid square so point lookups only test a few."""

    def __init__(self, shapes: list[Shape], cell_km: float = 100.0):
        self.shapes = shapes
        self.cell = cell_km
        self.buckets = defaultdict(list)
        for k, s in enumerate(shapes):
            x0, y0, x1, y1 = s.bbox
            for gx in range(int(x0 // cell_km), int(x1 // cell_km) + 1):
                for gy in range(int(y0 // cell_km), int(y1 // cell_km) + 1):
                    self.buckets[(gx, gy)].append(k)

    def locate(self, x, y) -> int:
        for k in self.buckets.get((int(x // self.cell), int(y // self.cell)), ()):
            if self.shapes[k].contains(x, y):
                return k
        return -1


def simplify(points, min_km):
    if len(points) < 3:
        return points
    out = [points[0]]
    for p in points[1:-1]:
        if math.dist(p, out[-1]) >= min_km:
            out.append(p)
    out.append(points[-1])
    return out


def clip_segment(p, q, w, h):
    """Liang–Barsky: the part of segment p→q inside [0,w]×[0,h], or None."""
    (x0, y0), (x1, y1) = p, q
    dx, dy = x1 - x0, y1 - y0
    t0, t1 = 0.0, 1.0
    for pk, qk in ((-dx, x0), (dx, w - x0), (-dy, y0), (dy, h - y0)):
        if pk == 0:
            if qk < 0:
                return None
            continue
        t = qk / pk
        if pk < 0:
            t0 = max(t0, t)
        else:
            t1 = min(t1, t)
        if t0 > t1:
            return None
    return (x0 + t0 * dx, y0 + t0 * dy), (x0 + t1 * dx, y0 + t1 * dy)


def clip_polyline(pts, w, h):
    pieces, cur = [], []
    for p, q in zip(pts, pts[1:]):
        seg = clip_segment(p, q, w, h)
        if seg is None:
            if len(cur) >= 2:
                pieces.append(cur)
            cur = []
            continue
        a, b = seg
        if cur and math.dist(cur[-1], a) < 1e-9:
            cur.append(b)
        else:
            if len(cur) >= 2:
                pieces.append(cur)
            cur = [a, b]
        if b != q:
            pieces.append(cur)
            cur = []
    if len(cur) >= 2:
        pieces.append(cur)
    return pieces


def load_geojson(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)["features"]
