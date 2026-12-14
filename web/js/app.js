// Boot, events, search, lenses, URL state.
import { atlasTray } from "./atlas.js";
import { MapView, RAMP } from "./render.js";
import { cityPanel, provincePanel, overviewPanel, almanacTable, aboutSheet } from "./panel.js";
import { fmtGdpShort, esc } from "./format.js";

const $ = (sel) => document.querySelector(sel);
const NICE_KM = [10, 20, 50, 100, 200, 500, 1000, 2000];


async function loadData() {
  const names = ["world", "cities", "provinces", "lenses", "nation", "sources", "quarter", "atlas"];
  const [world, citiesRaw, provincesRaw, lenses, nation, sources, quarter, atlas] = await Promise.all(
    names.map((n) => fetch(`data/${n}.json`).then((r) => {
      if (!r.ok) throw new Error(`${n}.json: ${r.status}`);
      return r.json();
    }))
  );
  for (const p of provincesRaw.provinces) {
    const yi = quarter.regionalYi[p.short];
    if (yi) p.quarterGDP = yi * 1e8;
  }
  lenses.unshift({ id: "quarter", name: "2026 前三季 GDP", kind: "province",
    field: "quarterGDP", format: "yi", unit: "亿元", scale: 1e8,
    rule: quarter.period + "地区生产总值，现价累计，31 个省级地区", source: "对外经济贸易大学数字经济实验室，表 1" });
  const cities = citiesRaw.cities;
  for (const c of cities) {
    const row=atlas.cities[c.id].sectors;
    const ratio=atlas.cities[c.id].ratio;
    if (!c.industry && ratio) {
      c.industryYear=ratio[0];
      c.industryRatio=ratio.slice(1,4);
      c.wikiIndustry=ratio[4] || atlas.cities[c.id].rev;
      c._ind2share=ratio[2];
    }
    if(!c.industry && row) {
      const [year,primary,secondary,tertiary]=row;
      c.industryYear=year;
      c.industry={primary:primary*1e8,secondary:secondary*1e8,tertiary:tertiary*1e8};
      c.wikiIndustry=atlas.cities[c.id].rev;
    }
    if(c.industry) c._ind2share=100*c.industry.secondary/Object.values(c.industry).reduce((a,b)=>a+b,0);
  }
  const citiesSorted = [...cities].sort((a, b) => (b.gdp || 0) - (a.gdp || 0));
  // 地图旗标先画省会（首府）和省内 GDP 第一的城市，其余城市补空位
  const priority = citiesSorted.filter((c) => c.capital || c.provinceTop);
  const bannerOrder = priority.concat(citiesSorted.filter((c) => !(c.capital || c.provinceTop)));
  return {
    world, quarter, atlas,
    cities,
    cityById: new Map(cities.map((c) => [c.id, c])),
    citiesSorted,
    bannerOrder,
    provinces: provincesRaw.provinces,
    provByCode: new Map(provincesRaw.provinces.map((p) => [p.code, p])),
    provBounds: provinceBounds(world, provincesRaw.provinces),
    lenses,
    nation,
    sources,
  };
}

// 每个省在地图上的包围盒，搜索省份后把镜头切过去
function provinceBounds(world, provinces) {
  const { radius, cols } = world.grid;
  const sx = Math.sqrt(3) * radius;
  const boxes = new Map();
  for (let i = 0; i < world.owner.length; i++) {
    const oi = world.owner[i];
    if (oi < 0) continue;
    const row = Math.floor(i / cols);
    const col = i % cols;
    const x = sx * (col + 0.5 * (row & 1));
    const y = 1.5 * radius * row;
    const b = boxes.get(oi);
    if (!b) boxes.set(oi, { x0: x, x1: x, y0: y, y1: y });
    else {
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      if (y > b.y1) b.y1 = y;
    }
  }
  const byCode = new Map();
  provinces.forEach((p, i) => {
    // 澳门没有整格陆地，用省名位置兜底
    byCode.set(p.code, boxes.get(i) || (p.label ? {
      x0: p.label.x - 80, x1: p.label.x + 80,
      y0: p.label.y - 80, y1: p.label.y + 80,
    } : null));
  });
  return byCode;
}

function fmtLensValue(v, format) {
  if (v == null) return "—";
  if (format === "yi") return v >= 1e12 ? (v / 1e12).toFixed(1) + "万亿" : Math.round(v / 1e8) + "亿";
  if (format === "yuan") return Math.round(v).toLocaleString("zh-CN");
  if (format === "wan") return Math.round(v / 1e4).toLocaleString("zh-CN") + "万";
  if (format === "pct") return v.toFixed(1) + "%";
  return String(v);
}

async function main() {
  let data;
  try {
    data = await loadData();
  } catch (err) {
    document.body.innerHTML = `<div style="padding:80px;font:14px/1.8 -apple-system;color:#43321f">
      <h2 style="font-family:serif">数据没有加载</h2>
      <p>${esc(err.message)}</p>
      <p>请在项目根目录运行 <code>python3 -m pipeline.serve</code>，再打开提示的地址。</p></div>`;
    return;
  }

  const canvas = $("#map");
  const stage = $("#stage");
  const panel = $("#panel");
  const modal = $("#modal");
  const sheet = $("#sheet");
  const legend = $("#legend");
  const tip = $("#tip");
  const hint = $("#hint");
  const q = $("#q");
  const results = $("#results");

  const map = new MapView(canvas, data);
  let currentCity = null;
  let currentLens = "terrain";
  let almanacSort = { key: "gdp", dir: -1 };
  let panelOpen = false;

  const wide = () => window.innerWidth > 900;
  // 手机上侧栏是底部抽屉，把城市放在可见的上半屏
  const focusY = () => (wide() ? undefined : Math.max(90, (map.cssH - window.innerHeight * 0.62) / 2));

  const lensDefs = new Map();
  lensDefs.set("terrain", { id: "terrain", name: "山川浮雕" });
  for (const l of data.lenses) lensDefs.set(l.id, { ...l, kind: l.kind || "city" });

  let topic=-1, province=null, compareId=null;
  const tray=$("#tray");
  const peopleLenses=["pop","income","provurban"];
  function refreshTray() {
    tray.hidden=topic<0;
    document.body.classList.toggle("reading", topic>=0);
    for(const el of document.querySelectorAll("[data-topic]")) el.setAttribute("aria-pressed", Number(el.dataset.topic)===topic);
    tray.innerHTML=topic<0 ? "" : atlasTray(data,topic,currentCity,province,compareId);
    if(topic>=0 && !wide()) {
      panel.classList.remove("open");
      document.body.classList.remove("panel-open");
      panelOpen=false;
    }
  }
  function changeTopic(i) {
    if(i<0) {
      if(currentCity && topic>=0 && !wide()) openPanel(cityPanel(data.cityById.get(currentCity),data));
      applyLens(i===-1?"terrain":i===-2?"gdp":"pop");
      return;
    }
    if(map.lens?.kind==="province") {
      currentLens="terrain";
      map.setLens(null);
      updateLegend();
    }
    topic=i;
    refreshTray();
    if(currentCity) {
      const c=data.cityById.get(currentCity);
      map.centerOn(c.x,c.y,map.view.s,(map.cssH-tray.offsetHeight)/2);
    }
    syncURL();
  }
  $("#topics").onclick=e=>{
    const b=e.target.closest("[data-topic]");
    if(b) changeTopic(Number(b.dataset.topic));
  };
  tray.onchange=e=>{
    if(e.target.id==="compare") {compareId=e.target.value;refreshTray();}
    if(e.target.id==="atlasCity" && e.target.value) selectCity(e.target.value);
  };
  tray.onclick=e=>{
    if(e.target.hasAttribute("data-fold")) {
      applyLens(currentLens);
      const c=data.cityById.get(currentCity);
      if(c) map.centerOn(c.x,c.y,map.view.s);
      syncURL();
    }
    if(e.target.dataset.step) {
      const list=tray.querySelector(".cards,.sectors");
      list?.scrollBy({left:Number(e.target.dataset.step)*list.clientWidth*.86,behavior:"smooth"});
    }
  };
  document.addEventListener("error", e=>{
    if(e.target.tagName==="IMG") e.target.closest("figure")?.remove();
  },true);
  // ---------- URL ----------
  const params = new URLSearchParams(location.search);
  const initialCity = params.get("city");
  const initialLens = params.get("lens");
  const hasView = params.get("s") != null && params.get("x") != null && params.get("y") != null;

  function syncURL() {
    const p = new URLSearchParams();
    if (topic>=0) p.set("topic",topic);
    if (currentCity) p.set("city", currentCity);
    if (currentLens && currentLens !== "terrain") p.set("lens", currentLens);
    p.set("x", Math.round(map.view.x));
    p.set("y", Math.round(map.view.y));
    p.set("s", map.view.s.toFixed(3));
    if (location.protocol === "file:") return;
    history.replaceState(null, "", location.pathname + "?" + p.toString());
  }

  // ---------- legend ----------
  function updateLegend() {
    const info = map.lensInfo;
    if (!currentLens || currentLens === "terrain" || !info) {
      legend.hidden = true;
      return;
    }
    legend.hidden = false;
    $("#legendTitle").textContent = (currentLens === "quarter" ? "" : currentLens === "pop" ? "各市最近年份 · " : "2025 · ") + info.def.name + "（" + (info.def.kind === "province" ? "省级" : "市级") + "）";
    $("#legendBar").style.background = `linear-gradient(90deg, ${RAMP.join(",")})`;
    $("#legendLo").textContent = fmtLensValue(info.lo, info.def.format);
    $("#legendHi").textContent = fmtLensValue(info.hi, info.def.format);
  }

  // ---------- lenses ----------
  function renderLensChips() {
    const box = $("#lenses");
    box.innerHTML = "";
    for (const [id, def] of lensDefs) {
      if ((topic===-3)!==peopleLenses.includes(id)) continue;
      if (topic===-1 && id!=="terrain") continue;
      if (topic===-2 && id==="terrain") continue;
      const b = document.createElement("button");
      b.textContent = def.name;
      b.dataset.lens = id;
      b.className = id === currentLens ? "on" : "";
      box.appendChild(b);
    }
  }

  function boxScroll(id) {
    const el = document.querySelector('[data-lens="' + id + '"]');
    if (el) el.parentElement.scrollLeft = el.offsetLeft - 48;
  }
  function applyLens(id, silent) {
    currentLens = id;
    const def = lensDefs.get(id);
    if (!def || id === "terrain") {
      map.setLens(null);
    } else {
      map.setLens(def);
    }
    topic=id==="terrain"?-1:peopleLenses.includes(id)?-3:-2;
    refreshTray();
    renderLensChips();
    boxScroll(id);
    if (!silent && wide() && (id === "quarter" || panel.querySelector(".ranking"))) openOverview();
    if(!silent && currentCity) {
      const c=data.cityById.get(currentCity);
      map.centerOn(c.x,c.y,map.view.s,focusY());
    }
    updateLegend();
    if (!silent) syncURL();
  }

  // ---------- panel ----------
  function openPanel(html) {
    panel.innerHTML = html;
    panel.classList.add("open");
    document.body.classList.add("panel-open");
    panel.scrollTop = 0;
    panelOpen = true;
    map.panelReserve = wide() ? 368 : 0;
  }

  function closePanel() {
    panel.classList.remove("open");
    document.body.classList.remove("panel-open");
    panelOpen = false;
    province=null;
    map.panelReserve = 0;
    currentCity = null;
    province=null;
    refreshTray();
    map.select(null, null);
    syncURL();
  }

  function selectCity(id) {
    const c = data.cityById.get(id);
    if (!c) return;
    currentCity = id;
    province=null;
    openPanel(cityPanel(c, data));
    map.select("city", id);
    refreshTray();
    if(topic>=0) map.centerOn(c.x,c.y,Math.max(.32,map.view.s),(map.cssH-tray.offsetHeight)/2);
    syncURL();
    hideResults();
  }

  function selectProvince(code) {
    const p = data.provByCode.get(code);
    if (!p) return;
    currentCity = null;
    openPanel(provincePanel(p, data));
    province=code;
    refreshTray();
    map.select("province", code);
    syncURL();
  }

  function openOverview() {
    currentCity = null;
    openPanel(overviewPanel(data, currentLens === "quarter"));
    province=null;
    refreshTray();
    map.select(null, null);
    syncURL();
  }

  // ---------- modal ----------
  function renderAlmanac() {
    const list = [...data.cities].sort((a, b) => {
      const k = almanacSort.key;
      let av = a[k];
      let bv = b[k];
      if (k === "name" || k === "provinceName") {
        return String(av).localeCompare(String(bv), "zh-CN") * almanacSort.dir;
      }
      if (av == null) return 1;
      if (bv == null) return -1;
      return (av - bv) * almanacSort.dir;
    });
    sheet.innerHTML = `
      <button class="sheet-close" data-close="modal">×</button>
      <h2>城市百科</h2>
      <p class="lede">${data.cities.length} 个城市，按 GDP 排序；点表头换排序，点行看图。</p>
      ${almanacTable(list, almanacSort.key, almanacSort.dir, data)}`;
  }

  function openAlmanac() {
    renderAlmanac();
    modal.hidden = false;
  }

  function openAbout() {
    sheet.innerHTML = aboutSheet(data);
    modal.hidden = false;
  }

  function closeModal() {
    modal.hidden = true;
  }

  // ---------- tooltip ----------
  function showTip(x, y, html) {
    tip.innerHTML = html;
    tip.hidden = false;
    const stageRect = stage.getBoundingClientRect();
    const px = x - stageRect.left;
    const py = y - stageRect.top;
    tip.style.left = Math.min(stageRect.width - 230, px + 14) + "px";
    tip.style.top = Math.max(8, py + 16) + "px";
  }

  function hideTip() {
    tip.hidden = true;
  }

  // ---------- search ----------
  let searchIdx = -1;
  let searchHits = [];

  function hideResults() {
    results.hidden = true;
    searchIdx = -1;
  }

  function runSearch() {
    const text = q.value.trim();
    if (!text) return hideResults();
    const provs = data.provinces
      .filter((p) => p.name.includes(text) || p.short.includes(text))
      .sort((a, b) => (b.gdp || 0) - (a.gdp || 0))
      .slice(0, 3)
      .map((p) => ({ type: "province", p }));
    const cities = data.cities
      .filter((c) => c.name.includes(text) || c.full.includes(text))
      .sort((a, b) => (b.gdp || 0) - (a.gdp || 0))
      .slice(0, 8 - provs.length)
      .map((c) => ({ type: "city", c }));
    const hits = cities.some(h=>h.c.name===text || h.c.full===text) ? cities.concat(provs) : provs.concat(cities);
    searchHits = hits;
    searchIdx = hits.length ? 0 : -1;
    if (!hits.length) {
      results.innerHTML = `<div style="padding:10px 12px;font-size:12px;color:#8a7a62">没有找到「${esc(text)}」</div>`;
      results.hidden = false;
      return;
    }
    results.innerHTML = hits.map((h, i) => {
      if (h.type === "province") {
        return `
      <button data-province="${h.p.code}" class="${i === searchIdx ? "on" : ""}">
        <b>${esc(h.p.short)}</b><small>省级</small>
        <span class="val">${h.p.gdp ? fmtGdpShort(h.p.gdp) : "—"}</span>
      </button>`;
      }
      return `
      <button data-city="${h.c.id}" class="${i === searchIdx ? "on" : ""}">
        <b>${esc(h.c.name)}</b><small>${esc(h.c.provinceName)}</small>
        <span class="val">${h.c.gdp ? fmtGdpShort(h.c.gdp) : "—"}</span>
      </button>`;
    }).join("");
    results.hidden = false;
  }

  function moveSearch(delta) {
    if (!searchHits.length) return;
    searchIdx = (searchIdx + delta + searchHits.length) % searchHits.length;
    [...results.querySelectorAll("button")].forEach((b, i) => b.classList.toggle("on", i === searchIdx));
  }

  // 把镜头切到某省：按省界包围盒定缩放，面板占掉的宽度要扣掉
  function focusProvince(code) {
    const b = data.provBounds.get(code);
    if (!b) return;
    const availW = Math.max(320, map.cssW - map.panelReserve);
    const availH = wide() ? map.cssH * 0.72 : Math.max(180, focusY() * 2 - 40);
    const w = Math.max(b.x1 - b.x0, 240);
    const h = Math.max(b.y1 - b.y0, 200);
    const s = Math.max(0.22, Math.min(3, Math.min((availW * 0.86) / w, (availH * 0.86) / h)));
    map.centerOn((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, s, focusY());
  }

  function chooseSearch(i) {
    const hit = searchHits[i];
    if (!hit) return;
    q.value = "";
    hideResults();
    if (hit.type === "province") {
      selectProvince(hit.p.code);
      focusProvince(hit.p.code);
      syncURL();
      return;
    }
    const c = hit.c;
    selectCity(c.id);
    map.centerOn(c.x, c.y, Math.max(0.55, map.view.s), topic>=0?(map.cssH-tray.offsetHeight)/2:focusY());
    syncURL();
  }

  q.addEventListener("input", runSearch);
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); moveSearch(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); moveSearch(-1); }
    else if (e.key === "Enter") { e.preventDefault(); chooseSearch(searchIdx); }
    else if (e.key === "Escape") { hideResults(); q.blur(); }
  });
  results.addEventListener("mousedown", (e) => {
    const b = e.target.closest("[data-city],[data-province]");
    if (!b) return;
    e.preventDefault();
    const i = b.dataset.province
      ? searchHits.findIndex((h) => h.type === "province" && h.p.code === b.dataset.province)
      : searchHits.findIndex((h) => h.type === "city" && h.c.id === b.dataset.city);
    chooseSearch(i);
  });

  // ---------- pointer ----------
  let drag = null;

  canvas.addEventListener("pointerdown", (e) => {
    // 合成事件（自动化测试）没有活动指针，捕获会抛错，直接跳过
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    drag = { x: e.clientX, y: e.clientY, ox: e.clientX, oy: e.clientY, moved: false };
    canvas.classList.add("dragging");
  });

  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (Math.abs(e.clientX - drag.ox) + Math.abs(e.clientY - drag.oy) > 4) drag.moved = true;
      if (drag.moved) map.panBy(dx, dy);
      return;
    }
    const hit = map.hit(px, py);
    if (hit.cell !== map.hover) {
      map.hover = hit.cell;
      map.requestRender();
    }
    if (hit.province && map.lens?.kind === "province") {
      const p = data.provByCode.get(hit.province);
      const period = currentLens === "quarter" ? "" : "2025 年 ";
      showTip(e.clientX, e.clientY, `<b>${esc(p.short)}</b><br>${period}${map.lens.name}　<em>${fmtLensValue(p[map.lens.field], map.lens.format)}</em>`);
      canvas.style.cursor = "pointer";
    } else if (hit.cityId && map.lens) {
      const c = data.cityById.get(hit.cityId);
      const year = currentLens === "pop" ? c.popYear : 2025;
      const note = currentLens === "percapita" ? "（估算）" : "";
      showTip(e.clientX, e.clientY, `<b>${esc(c.name)}</b><br>${year} 年 ${map.lens.name}${note}　<em>${fmtLensValue(c[map.lens.field], map.lens.format)}</em>`);
      canvas.style.cursor = "pointer";
    } else if (hit.cityId) {
      const c = data.cityById.get(hit.cityId);
      const g = c.growthPct != null ? `　<small>名义 ${c.growthPct > 0 ? "+" : ""}${c.growthPct.toFixed(1)}%</small>` : "";
      showTip(e.clientX, e.clientY, `<b>${esc(c.name)}</b>　<small>${esc(c.provinceName)}</small><br>
        <small>2025 年 GDP</small> <em>${c.gdp ? fmtGdpShort(c.gdp) : "—"}</em>${g}`);
      canvas.style.cursor = "pointer";
    } else if (hit.province) {
      const p = data.provByCode.get(hit.province);
      const g = p.growthPct != null ? `　<small>名义 ${p.growthPct > 0 ? "+" : ""}${p.growthPct.toFixed(1)}%</small>` : "";
      showTip(e.clientX, e.clientY, `<b>${esc(p.short)}</b>　<small>省级</small><br>
        <small>2025 年 GDP</small> <em>${p.gdp ? fmtGdpShort(p.gdp) : "—"}</em>${g}`);
      canvas.style.cursor = "pointer";
    } else {
      hideTip();
      canvas.style.cursor = "grab";
    }
  });

  canvas.addEventListener("pointerup", (e) => {
    canvas.classList.remove("dragging");
    if (drag && !drag.moved) {
      const rect = canvas.getBoundingClientRect();
      const hit = map.hit(e.clientX - rect.left, e.clientY - rect.top);
      if (hit.province && map.lens?.kind === "province") selectProvince(hit.province);
      else if (hit.cityId) selectCity(hit.cityId);
      else if (hit.province) selectProvince(hit.province);
    }
    drag = null;
    syncURL();
  });

  canvas.addEventListener("pointerleave", () => {
    hideTip();
    if (map.hover !== -1) {
      map.hover = -1;
      map.requestRender();
    }
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    map.zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0013));
    scheduleURL();
  }, { passive: false });

  canvas.addEventListener("dblclick", (e) => {
    const rect = canvas.getBoundingClientRect();
    map.zoomAt(e.clientX - rect.left, e.clientY - rect.top, 1.7);
    syncURL();
  });

  let urlTimer = 0;
  function scheduleURL() {
    clearTimeout(urlTimer);
    urlTimer = setTimeout(syncURL, 250);
  }

  // ---------- document-level clicks ----------
  document.addEventListener("click", (e) => {
    const close = e.target.closest("[data-close]");
    if (close) {
      if (close.dataset.close === "modal") closeModal();
      else closePanel();
      return;
    }
    const sort = e.target.closest("[data-sort]");
    if (sort) {
      const key = sort.dataset.sort;
      if (almanacSort.key === key) almanacSort.dir *= -1;
      else almanacSort = { key, dir: key === "name" ? 1 : -1 };
      renderAlmanac();
      return;
    }
    const region = e.target.closest("[data-region]");
    if (region) return selectProvince(region.dataset.region);
    const cityBtn = e.target.closest("[data-city]");
    if (cityBtn) {
      selectCity(cityBtn.dataset.city);
      if (cityBtn.closest("#modal")) closeModal();
      return;
    }
    const lensBtn = e.target.closest("[data-lens]");
    if (lensBtn) {
      applyLens(lensBtn.dataset.lens);
      return;
    }
  });

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!modal.hidden) closeModal();
      else if (!results.hidden) hideResults();
      else if (topic>=0) applyLens(currentLens);
      else if (panelOpen) closePanel();
    } else if (e.key === "+" || e.key === "=") {
      map.zoomAt(map.cssW / 2, map.cssH / 2, 1.3);
      syncURL();
    } else if (e.key === "-" || e.key === "_") {
      map.zoomAt(map.cssW / 2, map.cssH / 2, 1 / 1.3);
      syncURL();
    }
  });

  $("#almanacBtn").addEventListener("click", openAlmanac);
  $("#aboutBtn").addEventListener("click", openAbout);

  // ---------- scale bar ----------
  function updateScale() {
    const s = map.view.s;
    const target = 100 / s;
    let km = NICE_KM.find((v) => v >= target) || NICE_KM[NICE_KM.length - 1];
    $("#scaleLabel").textContent = km + " 公里";
    $("#scaleBar").style.width = Math.round(km * s) + "px";
  }
  map.onRender = updateScale;

  // ---------- resize ----------
  function resize() {
    map.resize();
    if(topic>=0) refreshTray();
    map.panelReserve = wide() && panelOpen ? 368 : 0;
    map.fit();
  }
  window.addEventListener("resize", resize);

  $("#overview").onclick = () => {
    q.value="";
    hideResults();
    hideTip();
    if(topic>=0) applyLens(currentLens,true);
    if(wide()) openOverview();
    else closePanel();
    $("#topics").scrollLeft=0;
    map.hover=-1;
    map.fit();
    syncURL();
  };
  $("#home").onclick = () => { map.fit(); syncURL(); };
  for (const [id, factor] of [["#plus",1.5],["#minus",1/1.5]]) {
    $(id).onclick = () => {
      map.zoomAt((map.cssW-map.panelReserve)/2,map.cssH/2,factor);
      syncURL();
    };
  }
  $("#labels").onclick = e => {
    map.hideLabels = !map.hideLabels;
    e.currentTarget.setAttribute("aria-pressed", !map.hideLabels);
    map.requestRender();
  };
  // ---------- boot ----------
  map.panelReserve = wide() ? 368 : 0;
  map.fit();
  if (hasView) {
    map.view = {
      x: Number(params.get("x")),
      y: Number(params.get("y")),
      s: Number(params.get("s")),
    };
    map.clampPan();
    map.requestRender();
  }
  applyLens(initialLens && lensDefs.has(initialLens) ? initialLens : "terrain", true);
  if (initialCity && data.cityById.has(initialCity)) {
    selectCity(initialCity);
    if (!hasView) {
      const c = data.cityById.get(initialCity);
      map.centerOn(c.x, c.y, 0.5, focusY());
    }
  } else if (wide()) {
    openOverview();
  }

  if(params.has("topic") && /^[0-6]$/.test(params.get("topic"))) changeTopic(Number(params.get("topic")));
  setTimeout(() => (hint.style.opacity = "0"), 7000);
}

main();
