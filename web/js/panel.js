// Side panel, almanac and about sheet.
import { cityCover } from "./atlas.js";
import { esc, fmtArea, fmtGdp, fmtPct, fmtPop, fmtYuan, fmtGdpShort, fmtNum } from "./format.js";

const TERRAIN_COLORS = { 1: "#9cc46b", 2: "#c3b45c", 3: "#b9784b", 4: "#dda94e", 5: "#8d7186", 6: "#f4f8f6" };

function stat(label, v, unit, foot) {
  return `<div class="stat"><div class="k">${esc(label)}</div>
    <div class="v">${esc(v)}${unit ? `<small>${esc(unit)}</small>` : ""}</div>
    ${foot ? `<div class="r">${esc(foot)}</div>` : ""}</div>`;
}

function signedPct(v) {
  if (v == null) return { v: "—", unit: "" };
  return { v: (v > 0 ? "+" : "") + v.toFixed(1), unit: "%" };
}

function terrainBar(area, world) {
  const total = Object.values(area.terrain || {}).reduce((a, b) => a + b, 0);
  if (!total) return "";
  const names = {};
  for (const t of world.terrainTable) names[t.id] = t.name;
  const items = Object.entries(area.terrain).map(([id, n]) => ({ id: Number(id), n })).sort((a, b) => b.n - a.n);
  const segs = items.map((it) => `<i style="width:${(100 * it.n / total).toFixed(2)}%;background:${TERRAIN_COLORS[it.id] || "#777"}"></i>`).join("");
  const legend = items.map((it) => `<span><b style="background:${TERRAIN_COLORS[it.id] || "#777"}"></b>${esc(names[it.id] || "—")} ${Math.round(100 * it.n / total)}%</span>`).join("");
  return `<div class="sec"><h3>地形构成</h3><div class="bar">${segs}</div><div class="bar-legend">${legend}</div></div>`;
}

function industryBar(ind, year) {
  if (!ind) return "";
  const parts = [
    ["第一产业", ind.primary, "#7fa85a"],
    ["第二产业", ind.secondary, "#c08a3e"],
    ["第三产业", ind.tertiary, "#3f7fa6"],
  ].filter((p) => p[1] != null);
  const total = parts.reduce((a, p) => a + p[1], 0);
  if (!total) return "";
  const segs = parts.map((p) => `<i style="width:${(100 * p[1] / total).toFixed(2)}%;background:${p[2]}"></i>`).join("");
  const legend = parts.map((p) => `<span><b style="background:${p[2]}"></b>${p[0]} ${(100 * p[1] / total).toFixed(1)}%</span>`).join("");
  return `<div class="sec"><h3>三次产业${year ? `（${year} 年）` : ""}</h3><div class="bar">${segs}</div><div class="bar-legend">${legend}</div></div>`;
}

function cityRows(list, data, limit = 8) {
  const rows = list.slice(0, limit).map((c, i) => `
    <div class="row" data-city="${c.id}">
      <span class="idx">${i + 1}</span>
      <span class="nm">${esc(c.name)}</span>
      <span class="pr">${esc(c.provinceName || "")}</span>
      <span class="vv">${c.gdp ? fmtGdpShort(c.gdp) : "—"}</span>
    </div>`).join("");
  return `<div class="rows">${rows}</div>`;
}

export function cityPanel(c, data) {
  const popNote = c.pop == null ? "未收录"
    : c.popYear === 2025 ? "2025 年末"
    : c.popYear === 2023 ? "2023 年末" : "2020 年普查";
  const gdp = fmtGdp(c.gdp);
  const pc = fmtYuan(c.perCapita);
  const pop = fmtPop(c.pop);
  const income = fmtYuan(c.income);
  const growth = signedPct(c.growthPct);
  const ind2 = fmtPct(c._ind2share);
  const density = c.density ? { v: fmtNum(c.density), unit: "人/平方公里" } : { v: "—", unit: "" };
  const areaKm = c.areaKm2;

  const gdpFoot = c.gdp
    ? [c.rankGdp ? `全国第 ${c.rankGdp} 位` : "", c.provinceShare ? `占全省 ${(c.provinceShare * 100).toFixed(1)}%` : ""].filter(Boolean).join(" · ")
    : "2025 年未收录";
  const pcFoot = c.perCapita
    ? [c.rankPerCapita ? `全国第 ${c.rankPerCapita} 位` : "", c.perCapitaPopYear && c.perCapitaPopYear !== 2025 ? "按最近人口估算" : ""].filter(Boolean).join(" · ")
    : "人口或 GDP 缺失";
  const incFoot = c.income ? (c.rankIncome ? `全国第 ${c.rankIncome} 位` : "2025 年") : "未收录";

  const peers = (c.peers || []).map((id) => {
    const p = data.cityById.get(id);
    if (!p) return "";
    return `<button data-city="${p.id}">${esc(p.name)}<span style="color:#9b5a3c"> · ${p.gdp ? fmtGdpShort(p.gdp) : "—"}</span></button>`;
  }).join("");

  return `
  <div class="p-head">
    <button class="p-close" data-close="panel" aria-label="关闭">×</button>
    <div class="p-kicker">${esc(c.provinceName)} · ${esc(c.kindLabel || "城市")}</div>
    <h2>${esc(c.name)}</h2>
    <div class="p-sub">${esc(c.full)}${areaKm ? " · 辖区约 " + fmtArea(areaKm) : ""}${c.hexes ? ` · 图上 ${c.hexes} 个六边形` : ""}</div>
  </div>
  <div class="p-body">
    <div class="stats">
      ${stat("地区生产总值", gdp.v, gdp.unit, gdpFoot)}
      ${stat("人均 GDP", pc.v, pc.unit, pcFoot)}
      ${stat("常住人口", pop.v, pop.unit, popNote)}
      ${stat("城镇居民收入", income.v, income.unit, incFoot)}
      ${stat("GDP 名义增速", growth.v, growth.unit, "现价同比，未扣价格")}
      ${stat("人口密度", density.v, density.unit, c.rankDensity ? `全国第 ${c.rankDensity} 位` : "")}
      ${stat("辖区面积", areaKm ? fmtNum(areaKm) : "—", "平方公里", "边界量算")}
      ${stat("第二产业占比", ind2.v, ind2.unit, c._ind2share ? `${c.industryYear || 2023} 年` : "未收录")}
    </div>
    ${cityCover(c,data)}
    ${terrainBar(c, data.world)}
    ${industryBar(c.industry, c.industryYear)}
    ${peers ? `<div class="sec"><h3>经济体量相近的城市</h3><div class="peers">${peers}</div></div>` : ""}
    <div class="src">
      2025 年 GDP、名义增速、城镇居民收入来自各市统计公报（鸥维数据汇编）；人口为${popNote}；${c.industry || c.industryRatio ? `三次产业为 ${c.industryYear} 年，来自${c.wikiIndustry?"维基百科":"chinaciv"}；` : "三次产业暂无完整数据；"}辖区面积按边界量算，与官方辖区面积可能有出入。
      ${c.gdp == null ? `该市 2025 年 GDP 未收录，图上不上色。${c.gdpPrev ? `2023 年 GDP 为 ${fmtGdp(c.gdpPrev).v} ${fmtGdp(c.gdpPrev).unit}。` : ""}` : ""}
    </div>
  </div>`;
}

function latest(data, p, annual = true) {
  const q = data.quarter;
  const yi = p ? q.regionalYi[p.short] : q.nationalYi;
  if (!yi) return "";
  const rank = 1 + Object.values(q.regionalYi).filter(v => v > yi).length;
  return `<section class="latest">
    <div>${q.period} · GDP</div>
    <strong>${yi.toLocaleString("zh-CN")}</strong> 亿元
    <div>${p ? "31 个省级地区中排名第 " + rank : "按不变价同比增长 " + q.realGrowth + "%"} ·
    <a href="${p ? q.regionalSource : q.nationalSource}" target="_blank" rel="noopener">${p ? "对外经贸大学 · 表 1" : "国家统计局 · 表 1"} ↗</a></div>
  </section>${annual ? '<h3 class="annual">2025 年度指标</h3>' : ''}`;
}

export function provincePanel(p, data) {
  const gdp = fmtGdp(p.gdp);
  const pop = fmtPop(p.pop);
  const pc = fmtYuan(p.perCapita);
  const urban = fmtPct(p.urbanizationPct);
  const uinc = fmtYuan(p.urbanIncome);
  const rinc = fmtYuan(p.ruralIncome);
  const fiscal = fmtGdp(p.fiscalRevenue);
  const density = p.density ? { v: fmtNum(p.density), unit: "人/平方公里" } : { v: "—", unit: "" };
  const cities = data.cities.filter((c) => c.province === p.code).sort((a, b) => (b.gdp || 0) - (a.gdp || 0));

  return `
  <div class="p-head">
    <button class="p-close" data-close="panel" aria-label="关闭">×</button>
    <div class="p-kicker">省级行政区 · ${esc(p.code)}</div>
    <h2>${esc(p.short)}</h2>
    <div class="p-sub">${esc(p.name)} · 收录 ${cities.length} 个城市${p.areaKm2 ? " · 约 " + fmtArea(p.areaKm2) : ""}</div>
  </div>
  <div class="p-body">
    ${latest(data, p)}
    <div class="stats">
      ${stat("地区生产总值", gdp.v, gdp.unit, p.gdp ? [p.gdpRank ? `全国第 ${p.gdpRank} 位` : "", p.shareNation ? `占全国 ${(p.shareNation * 100).toFixed(1)}%` : ""].filter(Boolean).join(" · ") : "未收录")}
      ${stat("常住人口", pop.v, pop.unit, p.popYear ? `${p.popYear} 年末${p.popRank ? ` · 全国第 ${p.popRank} 位` : ""}` : "")}
      ${stat("人均 GDP", pc.v, pc.unit, p.perCapitaRank ? `全国第 ${p.perCapitaRank} 位` : "")}
      ${stat("城镇化率", urban.v, urban.unit, "2025 年末")}
      ${stat("城镇居民收入", uinc.v, uinc.unit, "2025 年")}
      ${stat("农村居民收入", rinc.v, rinc.unit, "2025 年")}
      ${stat("一般公共预算收入", fiscal.v, fiscal.unit, "2025 年")}
      ${stat("人口密度", density.v, density.unit, p.areaKm2 ? "按边界量算面积" : "")}
    </div>
    ${p.growthPct != null ? `<div class="p-note">2025 年 GDP 现价同比 ${p.growthPct > 0 ? "+" : ""}${p.growthPct.toFixed(1)}%，未扣除价格因素。</div>` : ""}
    ${industryBar(p.industry, p.industryYear)}
    ${terrainBar(p, data.world)}
    <div class="sec"><h3>省内经济体量前八</h3>${cityRows(cities, data, 8)}</div>
    <div class="src">
      2025 年 GDP、人口、人均 GDP、城镇化率、城乡收入、一般公共预算收入来自各省统计公报（鸥维数据汇编）；三次产业为 ${p.industryYear || 2023} 年口径；面积按边界量算。
      ${p.gdp == null ? "该省 2025 年数据未收录，图上不上色。" : ""}
    </div>
  </div>`;
}

export function overviewPanel(data, ranked = false) {
  if (ranked) {
    const regions = data.provinces.filter(p => p.quarterGDP).sort((a,b) => b.quarterGDP-a.quarterGDP);
    return `<div class="p-head"><button class="p-close" data-close="panel">×</button>
      <div class="p-kicker">${data.quarter.period} · 现价累计</div><h2>地区生产总值</h2></div>
      <div class="p-body ranking">${latest(data, null, false)}
      <h3>31 个省级地区 · 亿元</h3>
      ${regions.map((p,i) => `<button data-region="${p.code}" style="--share:${100*p.quarterGDP/regions[0].quarterGDP}%">
        <small>${i+1}</small> ${esc(p.short)} <b>${fmtNum(p.quarterGDP/1e8)}</b></button>`).join("")}
      <p class="src"><a href="${data.quarter.regionalSource}" target="_blank" rel="noopener">对外经济贸易大学数字经济实验室 · 表 1 ↗</a></p></div>`;
  }
  const n = data.nation;
  const top = data.citiesSorted.slice(0, 10);
  const land = data.world.terrain.reduce((k, t) => k + (t > 0 ? 1 : 0), 0);
  return `
  <div class="p-head">
    <button class="p-close" data-close="panel" aria-label="关闭">×</button>
    <div class="p-kicker">全国概览 · 2026 / 09</div>
    <h2>中国</h2>
    <div class="p-sub">${data.cities.length} 个城市 · ${land.toLocaleString("zh-CN")} 个陆地六边形</div>
  </div>
  <div class="p-body">
    ${latest(data)}
    <div class="stats">
      ${stat("国内生产总值", (n.gdp / 1e12).toFixed(2), "万亿元", `同比 +${(n.gdpGrowth * 100).toFixed(1)}%`)}
      ${stat("年末人口", (n.population / 1e8).toFixed(2), "亿人", "2025 年末")}
      ${stat("人均 GDP", fmtNum(n.perCapita), "元", "2025 年")}
      ${stat("城镇化率", (n.urbanization * 100).toFixed(1), "%", "2025 年末")}
      ${stat("居民人均可支配收入", fmtNum(n.income), "元", "2025 年")}
      ${stat("R&D 经费强度", (n.rdShare * 100).toFixed(2), "%", "占 GDP")}
      ${stat("陆地面积", "960", "万平方公里", "约数")}
      ${stat("城市数", String(data.cities.length), "个", "含港澳台")}
    </div>
    <div class="sec"><h3>2025 年城市 GDP 前十</h3>${cityRows(top, data, 10)}</div>
    <div class="sec"><h3>怎么读</h3>
      <div class="p-note">每格对边间距约 43.3 公里，面积约 1,624 平方公里。搜索或点击城市，再从下方分类浏览图文与产业数据。点击右上角“全国”返回全图。</div>
    </div>
    <div class="src">国家数据：国家统计局《2025 年国民经济和社会发展统计公报》。城市与省份数据见各市、各省 2025 年统计公报。</div>
  </div>`;
}

export function almanacTable(cities, sortKey, dir, data) {
  const keys = [
    ["name", "城市"], ["provinceName", "省份"], ["gdp", "GDP（亿元）"],
    ["growthPct", "名义增速"], ["perCapita", "人均（元）"], ["pop", "人口（万人）"],
    ["income", "城镇收入（元）"],
  ];
  const head = keys.map(([k, label]) => {
    const arrow = sortKey === k ? (dir > 0 ? " ↑" : " ↓") : "";
    return `<th data-sort="${k}">${label}${arrow}</th>`;
  }).join("");
  const rows = cities.map((c) => {
    const gdp = c.gdp ? Math.round(c.gdp / 1e8).toLocaleString("zh-CN") : "—";
    const pc = c.perCapita ? Math.round(c.perCapita).toLocaleString("zh-CN") : "—";
    const pop = c.pop ? Math.round(c.pop / 1e4).toLocaleString("zh-CN") : "—";
    const inc = c.income ? Math.round(c.income).toLocaleString("zh-CN") : "—";
    const g = c.growthPct != null ? (c.growthPct > 0 ? "+" : "") + c.growthPct.toFixed(1) + "%" : "—";
    return `<tr data-city="${c.id}">
      <td>${esc(c.name)}</td><td class="dim">${esc(c.provinceName)}</td>
      <td>${gdp}</td><td>${g}</td><td>${pc}</td><td>${pop}</td><td>${inc}</td></tr>`;
  }).join("");
  return `<table class="tbl"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

export function aboutSheet(data) {
  const src = data.sources.map((s) => `
    <div class="source"><b>${esc(s.title)}</b>
      <p>${esc(s.publisher)} · ${esc(s.license)} · ${esc(s.year)}<br>用途：${esc(s.used)}
      ${s.note ? `<br>${esc(s.note)}` : ""}<br>${s.url.startsWith("http")
        ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a>`
        : esc(s.url)}</p>
    </div>`).join("");
  return `
    <button class="sheet-close" data-close="modal">×</button>
    <h2>关于这张图</h2>
    <p class="lede">把中国画成一张文明策略游戏的六边形地图：地形来自高程，城市数字来自 2025 年统计公报。</p>
    <h3>方法</h3>
    <ul>
      <li>投影：球面 Albers 等积圆锥（标准纬线 25°N / 47°N），单位公里。等积保证每个六边形代表同样的面积。</li>
      <li>网格：尖顶六边形，外接圆半径 25 公里，交错行排列；每个格子约 1,624 平方公里。</li>
      <li>地形：对每个格子取 19 个采样点的高程，按均值与起伏分类为平原、丘陵、山地、高原、高山、雪山；浮雕使用 ETOPO1 高程插值与西北光照。细部纹理、垂直起伏和设色为艺术处理，底板仅作衬托。</li>
      <li>城市：地级行政区的边界来自 DataV，驻地取行政中心；GDP、增速、收入来自 2025 年统计公报；三次产业优先沿用原有 2023 年统计，缺项用维基百科注明年份的数据补录。</li>
      <li>人均 GDP：2025 年 GDP ÷ 最近一年常住人口。直辖市用 2025 年末人口，其余城市多为 2023 年末人口，属估算值。</li>
      <li>缺失即缺失：没有公开数据的城市在透镜上不上色，面板显示“—”，不按 0 处理。</li>
    </ul>
    <h3>城市图鉴</h3>
    <p>图鉴摘编自中文维基百科贡献者，文字经简体转换、删节和分类，按 <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a> 共享。点击卡片的“维基百科”查看对应版本及编辑历史。图片来自维基共享资源，各图作者和许可见“图源”。</p>
    <p>人物按出生年代大致分为历史人物与近当代人物，1912 年前后为参考界线，联系包括籍贯与活动地。企业含创办地、总部与主要经营地，院校含校区及历史沿革。选录不代表规模、声誉排名。地方风味可能跨市流传。</p>
    <h3>数据来源</h3>
    <p>${data.quarter.period} GDP · <a href="${data.quarter.nationalSource}" target="_blank" rel="noopener">国家统计局初步核算表 1</a> · <a href="${data.quarter.regionalSource}" target="_blank" rel="noopener">对外经济贸易大学数字经济实验室表 1</a>。地区总量取整至亿元，未收录港澳台。</p>
    <div class="sources">${src}</div>
    <h3>边界说明</h3>
    <ul>
      <li>省级、地级边界来自阿里云 DataV.GeoAtlas，依据标准地图编制；本图仅供学习与演示，未申请审图号，不作为权威地图使用。</li>
      <li>台湾省没有地级边界数据，六个城市按行政中心就近划分六边形，仅作示意。</li>
      <li>南海诸岛以附图呈现，主图范围截至约北纬 17°。</li>
    </ul>
    <h3>已知局限</h3>
    <ul>
      <li>地形由高程推断，不能区分森林、草原、沙漠、耕地等地表覆盖。</li>
      <li>城市面积为边界量算值，与官方辖区面积有出入；图上六边形面积另算。</li>
      <li>城市 GDP 为 2025 年初步核算数，部分城市后续可能修订；鸥维数据为第三方汇编，未逐市对照公报。</li>
      <li>港澳台未收录 2025 年数据，透镜上留灰；面板保留 2023 年旧值作参考。</li>
      <li>2025 年省级 GDP 加总约 139.38 万亿元，低于全国 140.19 万亿元，是省级核算与全国核算的已知差异，本图不做平差。</li>
      <li>省级常住人口加总约 14.03 亿，全国数为 14.05 亿，差额主要是现役军人。</li>
    </ul>`;
}
