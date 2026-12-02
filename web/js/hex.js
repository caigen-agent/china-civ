// Pointy-top hex grid, "odd-r" offset layout. Mirrors pipeline/core/hexgrid.py exactly.
export const SQRT3 = Math.sqrt(3);

const NEIGHBOURS = [
  [[1, 0], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1]],
  [[1, 0], [1, 1], [0, 1], [-1, 0], [0, -1], [1, -1]],
];

export class HexGrid {
  constructor(radius, cols, rows) {
    this.radius = radius;
    this.cols = cols;
    this.rows = rows;
  }

  get size() {
    return this.cols * this.rows;
  }

  index(col, row) {
    return row * this.cols + col;
  }

  colRow(index) {
    return [index % this.cols, Math.floor(index / this.cols)];
  }

  center(col, row) {
    return [SQRT3 * this.radius * (col + 0.5 * (row & 1)), 1.5 * this.radius * row];
  }

  centerOf(index) {
    const [col, row] = this.colRow(index);
    return this.center(col, row);
  }

  cellAt(x, y) {
    const r = this.radius;
    const q = (SQRT3 / 3 * x - y / 3) / r;
    const rr = (2 / 3 * y) / r;
    const cx = q;
    const cz = rr;
    const cy = -cx - cz;
    let rx = Math.floor(cx + 0.5);
    let ry = Math.floor(cy + 0.5);
    let rz = Math.floor(cz + 0.5);
    const dx = Math.abs(rx - cx);
    const dy = Math.abs(ry - cy);
    const dz = Math.abs(rz - cz);
    if (dx > dy && dx > dz) rx = -ry - rz;
    else if (dy <= dz) rz = -rx - ry;
    const row = rz;
    const col = rx + Math.floor((row - (row & 1)) / 2);
    if (col >= 0 && col < this.cols && row >= 0 && row < this.rows) return this.index(col, row);
    return -1;
  }

  neighbours(index) {
    const [col, row] = this.colRow(index);
    const out = [];
    for (const [dc, dr] of NEIGHBOURS[row & 1]) {
      const c = col + dc;
      const r = row + dr;
      if (c >= 0 && c < this.cols && r >= 0 && r < this.rows) out.push(this.index(c, r));
    }
    return out;
  }

  corners(index) {
    const [x, y] = this.centerOf(index);
    const r = this.radius;
    const out = [];
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 30);
      out.push([x + r * Math.cos(a), y + r * Math.sin(a)]);
    }
    return out;
  }
}
