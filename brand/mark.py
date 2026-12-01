"""The CorridorPay mark: a corridor of arches seen head-on, drawn as pixels.
Four nested arches recede toward the end of the corridor. Run: python3 brand/make_brand.py"""
import math

INK, VIOLET, PINK, CREAM = "#2A1F3D", "#8A6DE9", "#F4A7D3", "#FFF4E4"
GRID = 16
# (centre x, centre y of the round top, radius). Straight sides run down to the floor.
ARCHES = [(8, 8.0, 8.0), (8, 9.5, 5.5), (8, 11.0, 3.4), (8, 12.4, 1.6)]


def margin(k, x, y):
    """Distance inside arch k (positive = inside)."""
    cx, cy, r = ARCHES[k]
    if y >= cy:
        return r - abs(x - cx)
    return r - math.hypot(x - cx, y - cy)


def mark_cells(colors, dither=True):
    """Returns {(col,row): hex}. colors = one colour per band, outermost first."""
    cells = {}
    for row in range(GRID):
        for col in range(GRID):
            x, y = col + 0.5, row + 0.5
            depth = -1
            for k in range(len(ARCHES)):
                if margin(k, x, y) >= 0:
                    depth = k
            if depth < 0:
                continue
            color = colors[depth]
            if dither:
                # checker-dither a thin seam where this band meets the next one inward / outward
                nxt = depth + 1
                if nxt < len(ARCHES) and y < ARCHES[nxt][1] and abs(margin(nxt, x, y)) < 0.55 and (col + row) % 2 == 0:
                    color = colors[nxt]
            cells[(col, row)] = color
    return cells


def rects_svg(cells, ox=0, oy=0, s=1):
    """Merge horizontal runs of the same colour into single rects (small, crisp SVG)."""
    out = []
    for row in range(GRID):
        col = 0
        while col < GRID:
            c = cells.get((col, row))
            if c is None:
                col += 1
                continue
            end = col
            while cells.get((end + 1, row)) == c:
                end += 1
            out.append(f'<rect x="{ox + col * s:g}" y="{oy + row * s:g}" width="{(end - col + 1) * s:g}" height="{s:g}" fill="{c}"/>')
            col = end + 1
    return "".join(out)
