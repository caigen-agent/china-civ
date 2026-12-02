// Number formatting shared by the map, panel and almanac.

export function fmtGdp(yuan) {
  if (yuan == null || !isFinite(yuan)) return { v: "—", unit: "" };
  if (yuan >= 1e12) return { v: (yuan / 1e12).toFixed(2), unit: "万亿元" };
  return { v: Math.round(yuan / 1e8).toLocaleString("zh-CN"), unit: "亿元" };
}

export function fmtGdpShort(yuan) {
  if (yuan == null || !isFinite(yuan)) return "—";
  if (yuan >= 1e12) return (yuan / 1e12).toFixed(2) + "万亿";
  return Math.round(yuan / 1e8).toLocaleString("zh-CN") + "亿";
}

export function fmtPop(p) {
  if (p == null || !isFinite(p)) return { v: "—", unit: "" };
  return { v: (p / 1e4).toLocaleString("zh-CN", { maximumFractionDigits: 0 }), unit: "万人" };
}

export function fmtPopShort(p) {
  if (p == null || !isFinite(p)) return "—";
  return (p / 1e4).toLocaleString("zh-CN", { maximumFractionDigits: 0 }) + "万";
}

export function fmtYuan(v) {
  if (v == null || !isFinite(v)) return { v: "—", unit: "" };
  return { v: Math.round(v).toLocaleString("zh-CN"), unit: "元" };
}

export function fmtPct(v) {
  if (v == null || !isFinite(v)) return { v: "—", unit: "" };
  return { v: v.toFixed(1), unit: "%" };
}

export function fmtArea(km2) {
  if (km2 == null) return "—";
  if (km2 >= 1e4) return (km2 / 1e4).toFixed(1) + " 万平方公里";
  return Math.round(km2).toLocaleString("zh-CN") + " 平方公里";
}

export function fmtNum(n) {
  return Math.round(n).toLocaleString("zh-CN");
}

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
