#!/usr/bin/env python3
"""Regenerate the original, transparent Moonbot sample sprite using Python stdlib only."""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

WIDTH, HEIGHT = 128, 160
pixels = bytearray(WIDTH * HEIGHT * 4)


def blend_pixel(x: int, y: int, color: tuple[int, int, int, int]) -> None:
    if not (0 <= x < WIDTH and 0 <= y < HEIGHT):
        return
    index = (y * WIDTH + x) * 4
    sr, sg, sb, sa = color
    dr, dg, db, da = pixels[index:index + 4]
    out_a = sa + (da * (255 - sa) + 127) // 255
    if out_a == 0:
        return
    for channel, source, dest in ((0, sr, dr), (1, sg, dg), (2, sb, db)):
        pixels[index + channel] = (source * sa + dest * da * (255 - sa) // 255 + out_a // 2) // out_a
    pixels[index + 3] = out_a


def ellipse(cx: float, cy: float, rx: float, ry: float, color: tuple[int, int, int, int]) -> None:
    for y in range(math.floor(cy - ry), math.ceil(cy + ry) + 1):
        for x in range(math.floor(cx - rx), math.ceil(cx + rx) + 1):
            dx, dy = (x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry
            if dx * dx + dy * dy <= 1:
                blend_pixel(x, y, color)


def rounded_rect(x0: int, y0: int, x1: int, y1: int, radius: int, color: tuple[int, int, int, int]) -> None:
    for y in range(y0, y1):
        for x in range(x0, x1):
            cx = min(max(x + 0.5, x0 + radius), x1 - radius)
            cy = min(max(y + 0.5, y0 + radius), y1 - radius)
            if (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= radius ** 2:
                blend_pixel(x, y, color)


def polygon(points: list[tuple[float, float]], color: tuple[int, int, int, int]) -> None:
    min_x = max(0, math.floor(min(point[0] for point in points)))
    max_x = min(WIDTH - 1, math.ceil(max(point[0] for point in points)))
    min_y = max(0, math.floor(min(point[1] for point in points)))
    max_y = min(HEIGHT - 1, math.ceil(max(point[1] for point in points)))
    for y in range(min_y, max_y + 1):
        for x in range(min_x, max_x + 1):
            px, py = x + 0.5, y + 0.5
            inside = False
            j = len(points) - 1
            for i, (xi, yi) in enumerate(points):
                xj, yj = points[j]
                if (yi > py) != (yj > py) and px < (xj - xi) * (py - yi) / (yj - yi) + xi:
                    inside = not inside
                j = i
            if inside:
                blend_pixel(x, y, color)


def line(x0: float, y0: float, x1: float, y1: float, radius: float, color: tuple[int, int, int, int]) -> None:
    left, right = math.floor(min(x0, x1) - radius), math.ceil(max(x0, x1) + radius)
    top, bottom = math.floor(min(y0, y1) - radius), math.ceil(max(y0, y1) + radius)
    dx, dy = x1 - x0, y1 - y0
    length_sq = dx * dx + dy * dy
    for y in range(top, bottom + 1):
        for x in range(left, right + 1):
            t = max(0.0, min(1.0, ((x + 0.5 - x0) * dx + (y + 0.5 - y0) * dy) / max(1.0, length_sq)))
            if (x + 0.5 - (x0 + t * dx)) ** 2 + (y + 0.5 - (y0 + t * dy)) ** 2 <= radius * radius:
                blend_pixel(x, y, color)


INK = (18, 30, 57, 255)
NAVY = (31, 51, 84, 255)
ICE = (105, 205, 224, 255)
GOLD = (255, 205, 102, 255)
GOLD_LIGHT = (255, 232, 166, 255)
ORANGE = (235, 113, 66, 255)
ORANGE_LIGHT = (255, 159, 91, 255)
RED = (221, 79, 79, 255)
WHITE = (255, 250, 225, 255)

# Soft glow and a small ground shadow.
ellipse(64, 82, 47, 66, (255, 195, 83, 28))
ellipse(64, 146, 31, 7, (13, 28, 49, 90))

# Backpack, boots, and arms sit behind the suit.
rounded_rect(83, 83, 103, 122, 9, NAVY)
rounded_rect(88, 88, 99, 116, 5, ICE)
rounded_rect(27, 89, 43, 108, 7, NAVY)
rounded_rect(24, 94, 41, 103, 4, ORANGE_LIGHT)
rounded_rect(85, 89, 101, 108, 7, NAVY)
rounded_rect(88, 94, 105, 103, 4, ORANGE_LIGHT)
rounded_rect(42, 126, 59, 145, 6, NAVY)
rounded_rect(69, 126, 86, 145, 6, NAVY)
rounded_rect(39, 138, 61, 146, 4, ICE)
rounded_rect(67, 138, 89, 146, 4, ICE)

# Suit body and bright chest panel.
rounded_rect(37, 73, 91, 132, 17, INK)
rounded_rect(41, 77, 87, 128, 14, ORANGE)
rounded_rect(50, 91, 78, 119, 7, ORANGE_LIGHT)
rounded_rect(55, 96, 73, 113, 5, GOLD)
ellipse(64, 104, 4, 4, WHITE)
ellipse(64, 104, 2, 2, ICE)

# Scarf tails and collar.
polygon([(45, 78), (60, 82), (49, 103), (44, 98)], RED)
polygon([(74, 79), (84, 76), (81, 95), (73, 88)], (180, 55, 63, 255))
polygon([(43, 74), (64, 81), (85, 74), (81, 85), (64, 90), (47, 84)], RED)
line(48, 81, 62, 86, 2, (255, 151, 121, 255))

# Helmet rim, face window, and friendly face.
ellipse(64, 49, 39, 38, INK)
ellipse(64, 48, 34, 33, ICE)
ellipse(64, 47, 29, 28, (196, 238, 237, 255))
ellipse(64, 49, 23, 21, NAVY)
ellipse(64, 47, 19, 17, GOLD)
ellipse(57, 44, 2.8, 4.0, INK)
ellipse(71, 44, 2.8, 4.0, INK)
ellipse(56.5, 42.8, 0.9, 1.1, WHITE)
ellipse(70.5, 42.8, 0.9, 1.1, WHITE)
line(57, 58, 61, 61, 1.7, INK)
line(61, 61, 67, 61, 1.7, INK)
line(67, 61, 71, 58, 1.7, INK)

# Helmet shine and side bolts.
ellipse(49, 30, 6, 3, (255, 255, 255, 200))
ellipse(44, 49, 2, 2, WHITE)
ellipse(84, 49, 2, 2, WHITE)

# Antenna with a tiny star-shaped beacon.
line(64, 15, 64, 20, 3, INK)
line(64, 16, 64, 21, 1.3, ICE)
ellipse(64, 12, 6, 6, GOLD)
ellipse(64, 12, 3, 3, GOLD_LIGHT)

# A floating moon pebble makes the character read as an explainer/cartoon sprite.
ellipse(105, 65, 11, 11, INK)
ellipse(105, 64, 8, 8, GOLD_LIGHT)
ellipse(108, 61, 2, 2, WHITE)

# PNG writer: transparent RGBA, filter type 0 for every scanline.
def chunk(kind: bytes, data: bytes) -> bytes:
    payload = kind + data
    return struct.pack('>I', len(data)) + payload + struct.pack('>I', zlib.crc32(payload) & 0xffffffff)

raw = bytearray()
for y in range(HEIGHT):
    raw.append(0)
    raw.extend(pixels[y * WIDTH * 4:(y + 1) * WIDTH * 4])
header = struct.pack('>IIBBBBB', WIDTH, HEIGHT, 8, 6, 0, 0, 0)
out = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(bytes(raw), 9)) + chunk(b'IEND', b'')
Path(__file__).with_name('moonbot.png').write_bytes(out)
print(f'Wrote moonbot.png ({len(out)} bytes)')
