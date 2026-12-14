// Canvas renderer: sea, hex terrain, borders, lakes, rivers, labels, city banners.
import { HexGrid, SQRT3 } from "./hex.js";
import { fmtGdpShort } from "./format.js";

const SERIF = '"Songti SC","STSong","Noto Serif CJK SC",serif';
const SANS = '-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';

export const RAMP = ["#f7ecd0", "#f0d99b", "#e5bd63", "#d99a45", "#c8743a", "#b04a30", "#8c2c22"];

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function rgb(c) {
  return `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
}

function rampColor(t) {
  t = Math.max(0, Math.min(1, t));
  const stops = RAMP.map(hexToRgb);
  const x = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return rgb(mix(stops[i], stops[i + 1], x - i));
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class MapView {
  constructor(canvas, data) {
    this.cv = canvas;
    this.ctx = canvas.getContext("2d");
    this.data = data;
    this.world = data.world;
    const g = this.world.grid;
    this.grid = new HexGrid(g.radius, g.cols, g.rows);
    this.cols = g.cols;
    this.rows = g.rows;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);

    this.view = { x: 0, y: 0, s: 0.2 };
    this.lens = null;
    this.lensInfo = null;
    this.sel = { type: null, id: null };
    this.hover = -1;
    this.banners = [];
    this.dirty = true;
    this.raf = 0;

    this.cssW = 1;
    this.cssH = 1;
    this.panelReserve = 0;

    this.buildColors();
    this.buildBorders();

    this.unitCorners = [];
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 30);
      this.unitCorners.push([Math.cos(a) * this.grid.radius, Math.sin(a) * this.grid.radius]);
    }

    this.land = new Path2D();
    this.world.owner.forEach((owner, i) => {
      if (owner < 0 || this.world.water[i]) return;
      this.grid.corners(i).forEach(([x,y], k) => {
        if (k) this.land.lineTo(x,y);
        else this.land.moveTo(x,y);
      });
      this.land.closePath();
    });
    this.relief = new Image();
    this.relief.onload = () => this.requestRender();
    this.relief.src = "data/relief.webp";
    this.resize();
  }

  // ---------- precomputation ----------
  buildColors() {
    const table = this.world.terrainTable;
    const base = {};
    for (const t of table) base[t.id] = hexToRgb(t.color);
    const sea = hexToRgb("#9cc7d0");
    const lake = hexToRgb("#a8d2d8");
    const mutedTarget = hexToRgb("#c9bfae");
    const n = this.world.terrain.length;
    this.fill = new Array(n);
    this.fillMuted = new Array(n);
    for (let i = 0; i < n; i++) {
      const t = this.world.terrain[i];
      if (t === 0) {
        this.fill[i] = this.world.water[i] === 0 ? rgb(base[1] || sea) : rgb(sea);
        this.fillMuted[i] = this.fill[i];
        continue;
      }
      const baseC = base[t] || sea;
      const f = 1 + 0.82 * (this.world.shade[i] / 255 - 1);
      this.fill[i] = rgb(baseC.map((v) => v * f));
      this.fillMuted[i] = rgb(mix(baseC, mutedTarget, 0.74));
    }
    // water hexes at lakes sit under the lake polygon; keep them dark
    for (let i = 0; i < n; i++) if (this.world.water[i] === 2) this.fill[i] = rgb(lake);
  }

  buildBorders() {
    const { owner, cols, rows } = { owner: this.world.owner, cols: this.cols, rows: this.rows };
    const inner = [];
    const national = [];
    const seen = new Set();
    const grid = this.grid;
    for (let idx = 0; idx < owner.length; idx++) {
      if (owner[idx] < 0) continue;
      const corners = grid.corners(idx);
      const [cx, cy] = grid.centerOf(idx);
      for (let k = 0; k < 6; k++) {
        const a = corners[k];
        const b = corners[(k + 1) % 6];
        const mx = (a[0] + b[0]) / 2;
        const my = (a[1] + b[1]) / 2;
        let nx = mx - cx;
        let ny = my - cy;
        const len = Math.hypot(nx, ny) || 1;
        const nb = grid.cellAt(mx + (nx / len) * 2, my + (ny / len) * 2);
        const other = nb >= 0 ? owner[nb] : -1;
        if (other === owner[idx]) continue;
        const key = nb >= 0 ? (idx < nb ? idx + ":" + nb : nb + ":" + idx) : idx + ":" + k;
        if (seen.has(key)) continue;
        seen.add(key);
        const seg = [a[0], a[1], b[0], b[1]];
        if (other < 0) national.push(seg);
        else inner.push(seg);
      }
    }
    this.bordersInner = inner;
    this.bordersNational = national;
  }

  // ---------- geometry ----------
  resize() {
    const rect = this.cv.getBoundingClientRect();
    this.cssW = Math.max(1, rect.width);
    this.cssH = Math.max(1, rect.height);
    this.cv.width = Math.round(this.cssW * this.dpr);
    this.cv.height = Math.round(this.cssH * this.dpr);
    this.requestRender();
  }

  fit() {
    const ww = this.world.width;
    const wh = this.world.height;
    const availW = Math.max(320, this.cssW - this.panelReserve);
    const s = Math.min((availW - 40) / ww, (this.cssH - 80) / wh);
    this.view.s = s;
    this.view.x = (availW - ww * s) / 2;
    this.view.y = (this.cssH - wh * s) / 2;
    this.requestRender();
  }

  toScreen(x, y) {
    return [x * this.view.s + this.view.x, y * this.view.s + this.view.y];
  }

  toWorld(px, py) {
    return [(px - this.view.x) / this.view.s, (py - this.view.y) / this.view.s];
  }

  zoomAt(px, py, factor) {
    const v = this.view;
    const s = Math.max(0.045, Math.min(6, v.s * factor));
    const k = s / v.s;
    v.x = px - (px - v.x) * k;
    v.y = py - (py - v.y) * k;
    v.s = s;
    this.clampPan();
    this.requestRender();
  }

  panBy(dx, dy) {
    this.view.x += dx;
    this.view.y += dy;
    this.clampPan();
    this.requestRender();
  }

  clampPan() {
    const v = this.view;
    const w = this.world.width * v.s;
    const h = this.world.height * v.s;
    const margin = 120;
    v.x = Math.min(this.cssW - margin, Math.max(margin - w, v.x));
    v.y = Math.min(this.cssH - margin, Math.max(margin - h, v.y));
  }

  centerOn(x, y, s, cy) {
    if (s) this.view.s = s;
    this.view.x = (this.cssW - this.panelReserve) / 2 - x * this.view.s;
    this.view.y = (cy == null ? this.cssH / 2 : cy) - y * this.view.s;
    this.clampPan();
    this.requestRender();
  }

  // ---------- lenses ----------
  setLens(def) {
    this.lens = def;
    this.lensInfo = null;
    if (!def) {
      this.requestRender();
      return null;
    }
    const isProv = def.kind === "province";
    const items = isProv ? this.data.provinces : this.data.cities;
    const allowNeg = def.field === "growthPct";
    const vals = [];
    for (const it of items) {
      const v = it[def.field];
      if (v != null && isFinite(v) && (allowNeg || v > 0)) vals.push(v);
    }
    vals.sort((a, b) => a - b);
    if (!vals.length) return null;
    const lo = vals[0];
    const hi = vals[vals.length - 1];
    const useLog = lo > 0 && hi / Math.max(lo, 1e-9) > 40;
    const t = (v) => {
      if (v == null || !isFinite(v)) return -1;
      if (!allowNeg && v <= 0) return -1;
      if (useLog) return (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo));
      return (v - lo) / (hi - lo || 1);
    };
    this.lensColor = new Map();
    for (const it of items) {
      const v = it[def.field];
      if (v == null || !isFinite(v)) continue;
      if (!allowNeg && v <= 0) continue;
      this.lensColor.set(it.id ?? it.code, rampColor(t(v)));
    }
    this.lensInfo = { lo, hi, useLog, def };
    this.requestRender();
    return this.lensInfo;
  }

  // ---------- selection ----------
  select(type, id) {
    this.sel = { type, id };
    this.requestRender();
  }

  // ---------- hit testing ----------
  hit(px, py) {
    for (let i = this.banners.length - 1; i >= 0; i--) {
      const b = this.banners[i];
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
        return { banner: b.id, cell: b.cell, cityId: b.id, province: b.province };
      }
    }
    for (const lb of this.labelBoxes || []) {
      if (px >= lb.x0 && px <= lb.x1 && py >= lb.y0 && py <= lb.y1) {
        return { cell: -1, province: lb.code, label: true };
      }
    }
    const [wx, wy] = this.toWorld(px, py);
    const cell = this.grid.cellAt(wx, wy);
    if (cell < 0) return { cell: -1 };
    const ci = this.world.city[cell];
    const cityId = ci >= 0 ? this.world.cityIds[ci] : null;
    const owner = this.world.owner[cell];
    const province = owner >= 0 ? this.data.provinces[owner].code : null;
    return { cell, cityId, province };
  }

  // ---------- render ----------
  requestRender() {
    this.dirty = true;
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.dirty) this.render();
    });
  }

  render() {
    this.dirty = false;
    const ctx = this.ctx;
    const dpr = this.dpr;
    const W = this.cssW;
    const H = this.cssH;
    const v = this.view;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sea = ctx.createLinearGradient(0, 0, 0, H);
    sea.addColorStop(0, "#38666a");
    sea.addColorStop(0.55, "#214951");
    sea.addColorStop(1, "#102f3a");
    ctx.fillStyle = sea;
    ctx.fillRect(0, 0, W, H);

    // world space
    ctx.setTransform(dpr * v.s, 0, 0, dpr * v.s, dpr * v.x, dpr * v.y);

    const [wx0, wy0] = this.toWorld(0, 0);
    const [wx1, wy1] = this.toWorld(W, H);
    const pad = 60;

    ctx.beginPath();
    for (let x = Math.floor(wx0/250)*250; x < wx1; x+=250) {
      ctx.moveTo(x,wy0); ctx.lineTo(x,wy1);
    }
    for (let y = Math.floor(wy0/250)*250; y < wy1; y+=250) {
      ctx.moveTo(wx0,y); ctx.lineTo(wx1,y);
    }
    ctx.strokeStyle = "#e6fffa12";
    ctx.lineWidth = .7/v.s;
    ctx.stroke();
    this.drawHexes(ctx, wx0 - pad, wy0 - pad, wx1 + pad, wy1 + pad);
    ctx.save();
    ctx.clip(this.land);
    this.drawLakes(ctx);
    this.drawRivers(ctx);
    ctx.restore();
    this.drawBorders(ctx);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.banners = [];
    this.labelBoxes = [];
    if (!this.hideLabels) {
      if (this.lens?.kind === "province" || (!this.lens && v.s < .23)) this.drawProvinceLabels(ctx);
      else this.drawBanners(ctx);
    }
    this.drawInset(ctx);
    this.drawVignette(ctx, W, H);
    if (this.onRender) this.onRender();
  }

  drawHexes(ctx, x0, y0, x1, y1) {
    const grid = this.grid;
    const w = this.world;
    const s = this.view.s;
    const fills = this.fill;
    const lens = this.lens;
    const lensColor = this.lensColor;
    const cityIds = w.cityIds;
    const provCodeByOwner = this.data.provinces.map((p) => p.code);
    const unit = this.unitCorners;
    const cols = this.cols;

    const raised = !lens && this.relief.naturalWidth;
    {
      ctx.save();
      ctx.translate(0, 6/s);
      ctx.fillStyle = "#655544";
      ctx.shadowColor = "rgba(19,40,47,.54)";
      ctx.shadowOffsetY = 6*this.dpr;
      ctx.shadowBlur = 14*this.dpr;
      ctx.fill(this.land);
      ctx.restore();
      ctx.fillStyle = "#bcc3b0";
      ctx.fill(this.land);
    }
    if (raised) {
      ctx.save();
      ctx.clip(this.land);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(this.relief, 0, 0, w.width, w.height);
      if (s > .22) {
        ctx.strokeStyle = "rgba(255,247,213,.2)";
        ctx.lineWidth = .65/s;
        ctx.stroke(this.land);
      }
      ctx.restore();
    } else {
      // land hexes, batched by fill colour
      const buckets = new Map();
      for (let idx = 0; idx < w.owner.length; idx++) {
        if (w.owner[idx] < 0 || w.water[idx] !== 0) continue;
        const col = idx % cols;
        const row = (idx / cols) | 0;
        const cx = SQRT3 * grid.radius * (col + 0.5 * (row & 1));
        const cy = 1.5 * grid.radius * row;
        if (cx < x0 || cx > x1 || cy < y0 || cy > y1) continue;
        let color = fills[idx];
        if (lens) {
          if (lens.kind === "province") {
            const code = provCodeByOwner[w.owner[idx]];
            color = lensColor.get(code) || "#c9bfae";
          } else {
            const ci = w.city[idx];
            const id = ci >= 0 ? cityIds[ci] : null;
            color = (id && lensColor.get(id)) || "#c9bfae";
          }
        }
        let arr = buckets.get(color);
        if (!arr) buckets.set(color, (arr = []));
        arr.push(cx, cy);
      }
      for (const [color, pts] of buckets) {
        ctx.fillStyle = color;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i += 2) {
          const cx = pts[i];
          const cy = pts[i + 1];
          ctx.moveTo(cx + unit[0][0], cy + unit[0][1]);
          for (let k = 1; k < 6; k++) ctx.lineTo(cx + unit[k][0], cy + unit[k][1]);
          ctx.closePath();
        }
        ctx.fill();
      }

    }
    // hover + selection outlines
    if (this.hover >= 0) this.outline(ctx, this.hover, "rgba(110,58,38,0.75)", 1.6 / s);
    if (this.sel.type === "city") {
      const ci = w.cityIndex[this.sel.id];
      if (ci != null) {
        for (let idx = 0; idx < w.city.length; idx++) {
          if (w.city[idx] === ci && w.owner[idx] >= 0) this.outline(ctx, idx, "#b8341f", 1.8 / s);
        }
      }
    }
  }

  outline(ctx, idx, color, width) {
    const [cx, cy] = this.grid.centerOf(idx);
    const unit = this.unitCorners;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(cx + unit[0][0], cy + unit[0][1]);
    for (let k = 1; k < 6; k++) ctx.lineTo(cx + unit[k][0], cy + unit[k][1]);
    ctx.closePath();
    ctx.stroke();
  }

  drawBorders(ctx) {
    const s = this.view.s;
    const draw = (segs, color, width) => {
      if (!segs.length) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = width / s;
      ctx.beginPath();
      for (let i = 0; i < segs.length; i++) {
        const g = segs[i];
        ctx.moveTo(g[0], g[1]);
        ctx.lineTo(g[2], g[3]);
      }
      ctx.stroke();
    };
    draw(this.bordersInner, "rgba(255,250,238,0.55)", .85);
    draw(this.bordersNational, "rgba(255,239,188,0.98)", 1.4);
  }

  drawLakes(ctx) {
    ctx.fillStyle = "#a3cfd6";
    ctx.strokeStyle = "rgba(70,130,145,0.45)";
    ctx.lineWidth = 0.8 / this.view.s;
    for (const l of this.world.lakes) {
      ctx.beginPath();
      for (const ring of l.rings) {
        if (ring.length < 3) continue;
        ctx.moveTo(ring[0][0], ring[0][1]);
        for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1]);
        ctx.closePath();
      }
      ctx.fill("evenodd");
      ctx.stroke();
    }
  }

  drawRivers(ctx) {
    const s = this.view.s;
    ctx.strokeStyle = "rgba(72,167,204,0.85)";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const r of this.world.rivers) {
      ctx.lineWidth = (r.w || 1.2) / s;
      ctx.beginPath();
      const p = r.pts;
      ctx.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
      ctx.stroke();
    }
    ctx.lineCap = "butt";
  }

  drawProvinceLabels(ctx) {
    const s = this.view.s;
    if (s < 0.055) return;
    const fs = Math.max(10, Math.min(20, 13 + 32 * (s - 0.16)));
    ctx.font = `bold ${fs+1}px ${SERIF}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    this.labelBoxes = [];
    for (const p of this.data.provinces) {
      if (!p.label) continue;
      const [x, y] = this.toScreen(p.label.x, p.label.y);
      if (x < -80 || y < -40 || x > this.cssW + 80 || y > this.cssH + 40) continue;
      if (s < .11 && ["11","12","31","81","82","64"].includes(p.code)) continue;
      const txt = p.short;
      const tw = ctx.measureText(txt).width;
      if (this.labelBoxes.some(b => x+tw/2 > b.x0 && x-tw/2 < b.x1 && y+fs/2 > b.y0 && y-fs/2 < b.y1)) continue;
      this.labelBoxes.push({ code: p.code, x0: x - tw / 2 - 5, x1: x + tw / 2 + 5, y0: y - fs / 2 - 4, y1: y + fs / 2 + 4 });
      ctx.strokeStyle = "rgba(22,40,37,0.72)";
      ctx.lineWidth = 3.6;
      ctx.strokeText(txt, x, y);
      ctx.fillStyle = "#fffcef";
      ctx.fillText(txt, x, y);
    }
  }

  drawBanners(ctx) {
    const s = this.view.s;
    const showVal = s >= 0.35 && (!this.lens || this.lens.field === "gdp");
    const cities = this.data.bannerOrder || this.data.citiesSorted;
    const placed = [];
    this.banners = [];
    const W = this.cssW;
    const H = this.cssH - 60; // 底部留给透镜条，旗标不钻到按钮下面

    for (const c of cities) {
      const [sx, sy] = this.toScreen(c.x, c.y);
      if (sx < -60 || sy < -40 || sx > W + 60 || sy > H + 40) continue;
      const sel = this.sel.type === "city" && this.sel.id === c.id;

      if (!sel && s < .32 && !c.capital && !c.provinceTop) continue;
      const name = c.name;
      const val = showVal && c.gdp ? fmtGdpShort(c.gdp) : "";
      ctx.font = `600 12px ${SANS}`;
      const nw = ctx.measureText(name).width;
      ctx.font = `10px ${SANS}`;
      const vw = val ? ctx.measureText(val).width : 0;
      const w = Math.max(nw, vw) + 16;
      const h = val ? 32 : 20;
      // 优先级城市依次试六个方位，再逐级外推，尽量不让省会和经济第一城被挤掉
      const priority = c.capital || c.provinceTop;
      const base = priority
        ? [[9, -h - 9, 1, -1], [-w - 9, -h - 9, -1, -1], [9, 9, 1, 1],
           [-w - 9, 9, -1, 1], [9, -h / 2, 1, 0], [-w - 9, -h / 2, -1, 0]]
        : [[9, -h - 9, 1, -1]];
      const spots = [];
      for (const d of priority ? [0, 26, 52] : [0]) {
        for (const [dx, dy, ux, uy] of base) spots.push([sx + dx + ux * d, sy + dy + uy * d]);
      }
      let bx = 0;
      let by = 0;
      let fit = false;
      for (const [px, py] of spots) {
        if (px < 2 || py < 2 || px + w > W - 4 || py + h > H - 2) continue;
        let clash = false;
        for (const r of placed) {
          if (px < r.x + r.w + 2 && px + w + 2 > r.x && py < r.y + r.h + 2 && py + h + 2 > r.y) { clash = true; break; }
        }
        if (!clash) { bx = px; by = py; fit = true; break; }
      }
      if (!fit) continue;
      placed.push({ x: bx, y: by, w, h });

      // leader：连到旗标靠近锚点的一边
      const ex = Math.min(Math.max(sx, bx + 2), bx + w - 2);
      const ey = Math.min(Math.max(sy, by + 2), by + h - 2);
      ctx.strokeStyle = "rgba(150,105,65,0.5)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // anchor diamond
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = sel ? "#c0402a" : "#e0a92e";
      ctx.strokeStyle = "rgba(70,45,25,0.8)";
      ctx.lineWidth = 1;
      ctx.fillRect(-3, -3, 6, 6);
      ctx.strokeRect(-3, -3, 6, 6);
      ctx.restore();

      ctx.fillStyle = sel ? "rgba(255,242,228,0.98)" : "rgba(253,247,232,0.94)";
      roundRect(ctx, bx, by, w, h, 4);
      ctx.fill();
      ctx.strokeStyle = sel ? "#b8341f" : "rgba(160,112,66,0.55)";
      ctx.lineWidth = sel ? 1.8 : 1;
      ctx.stroke();

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `600 12px ${SANS}`;
      ctx.fillStyle = sel ? "#8c2c1c" : "#3f2d1e";
      ctx.fillText(name, bx + 8, by + (val ? 10 : h / 2) + 0.5);
      if (val) {
        ctx.font = `10px ${SANS}`;
        ctx.fillStyle = sel ? "#b04627" : "#9a6234";
        ctx.fillText(val, bx + 8, by + 23);
      }

      this.banners.push({ id: c.id, cell: this.grid.cellAt(c.x, c.y), x: bx, y: by, w, h, province: c.province });
    }
  }

  drawInset(ctx) {
    const ins = this.world.inset;
    if (!ins || !ins.lines.length) return;
    const narrow = this.cssW < 861;
    const w = narrow ? 76 : 108;
    const h = narrow ? 102 : 146;
    const x = narrow ? 10 : 16;
    const y = this.cssH - h - (narrow ? 70 : 82);
    const padTop = 20;

    ctx.save();
    ctx.fillStyle = "rgba(250,244,228,0.92)";
    ctx.strokeStyle = "rgba(160,112,66,0.45)";
    ctx.lineWidth = 1;
    roundRect(ctx, x, y, w, h, 6);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    roundRect(ctx, x + 1, y + 1, w - 2, h - 2, 5);
    ctx.clip();

    const sx = (w - 12) / ins.width;
    const sy = (h - padTop - 10) / ins.height;
    const sc = Math.min(sx, sy);
    const ox = x + (w - ins.width * sc) / 2;
    const oy = y + padTop;

    ctx.fillStyle = "#cfd8b6";
    ctx.strokeStyle = "rgba(120,140,100,0.7)";
    ctx.lineWidth = 0.8;
    for (const ring of ins.land) {
      if (ring.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(ox + ring[0][0] * sc, oy + ring[0][1] * sc);
      for (let i = 1; i < ring.length; i++) ctx.lineTo(ox + ring[i][0] * sc, oy + ring[i][1] * sc);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    ctx.strokeStyle = "rgba(184,60,38,0.9)";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    for (const line of ins.lines) {
      if (line.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(ox + line[0][0] * sc, oy + line[0][1] * sc);
      for (let i = 1; i < line.length; i++) ctx.lineTo(ox + line[i][0] * sc, oy + line[i][1] * sc);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();

    ctx.fillStyle = "rgba(138,90,52,0.95)";
    ctx.font = `10px ${SANS}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("南海诸岛", x + 8, y + 6);
  }

  drawVignette(ctx, W, H) {
    const g = ctx.createRadialGradient(W * 0.5, H * 0.45, Math.min(W, H) * 0.25, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
    g.addColorStop(0, "rgba(120,80,40,0)");
    g.addColorStop(1, "rgba(110,72,36,0.16)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}
