"""Pointy-top hex grid, "odd-r" offset layout (odd rows shifted right).

Cell (col, row) centre: x = W * (col + 0.5*(row&1)), y = H * row,
W = sqrt(3)*radius, H = 1.5*radius. web/js/hex.js mirrors this exactly.
"""

from __future__ import annotations

import math

SQRT3 = math.sqrt(3)

_NEIGHBOURS = (
    ((1, 0), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1)),
    ((1, 0), (1, 1), (0, 1), (-1, 0), (0, -1), (1, -1)),
)


class HexGrid:
    def __init__(self, radius: float, cols: int, rows: int):
        self.radius = radius
        self.cols = cols
        self.rows = rows

    @classmethod
    def covering(cls, width: float, height: float, radius: float):
        return cls(radius, math.ceil(width / (SQRT3 * radius)) + 1, math.ceil(height / (1.5 * radius)) + 1)

    @property
    def size(self) -> int:
        return self.cols * self.rows

    def index(self, col: int, row: int) -> int:
        return row * self.cols + col

    def col_row(self, index: int) -> tuple[int, int]:
        return index % self.cols, index // self.cols

    def center(self, col: int, row: int) -> tuple[float, float]:
        return SQRT3 * self.radius * (col + 0.5 * (row & 1)), 1.5 * self.radius * row

    def cell_at(self, x: float, y: float) -> int:
        q = (SQRT3 / 3 * x - y / 3) / self.radius
        r = (2 / 3 * y) / self.radius
        cx, cz = q, r
        cy = -cx - cz
        rx, ry, rz = math.floor(cx + 0.5), math.floor(cy + 0.5), math.floor(cz + 0.5)
        dx, dy, dz = abs(rx - cx), abs(ry - cy), abs(rz - cz)
        if dx > dy and dx > dz:
            rx = -ry - rz
        elif dy <= dz:
            rz = -rx - ry
        row = rz
        col = rx + (row - (row & 1)) // 2
        if 0 <= col < self.cols and 0 <= row < self.rows:
            return self.index(col, row)
        return -1

    def neighbours(self, index: int) -> list[int]:
        col, row = self.col_row(index)
        out = []
        for dc, dr in _NEIGHBOURS[row & 1]:
            c, r = col + dc, row + dr
            if 0 <= c < self.cols and 0 <= r < self.rows:
                out.append(self.index(c, r))
        return out

    def corners(self, index: int, shrink: float = 1.0):
        x, y = self.center(*self.col_row(index))
        r = self.radius * shrink
        return [
            (x + r * math.cos(math.radians(60 * i - 30)), y + r * math.sin(math.radians(60 * i - 30)))
            for i in range(6)
        ]
