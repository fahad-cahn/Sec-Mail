"""Draw the extension's icons (a red tile with three white code dots) without any extra library.

Run:  python scripts/make_icons.py
"""

import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "extension" / "icons"
TILE = (215, 38, 61)  # the brand red
WHITE = (255, 255, 255)


def coverage(inside, x: int, y: int, samples: int = 4) -> float:
    """How much of pixel (x, y) the shape covers, for smooth edges."""
    hits = sum(
        inside(x + (i + 0.5) / samples, y + (j + 0.5) / samples)
        for i in range(samples)
        for j in range(samples)
    )
    return hits / samples**2


def icon(size: int) -> bytes:
    radius = size * 0.22

    def tile(px, py):
        cx = min(max(px, radius), size - radius)
        cy = min(max(py, radius), size - radius)
        return (px - cx) ** 2 + (py - cy) ** 2 <= radius**2

    dot = size * 0.105
    centres = [(size * f, size * 0.5) for f in (0.24, 0.5, 0.76)]

    def dots(px, py):
        return any((px - cx) ** 2 + (py - cy) ** 2 <= dot**2 for cx, cy in centres)

    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            alpha = coverage(tile, x, y)
            white = coverage(dots, x, y)
            rgb = [round(b + (w - b) * white) for b, w in zip(TILE, WHITE)]
            rows += bytes(rgb + [round(alpha * 255)])

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(bytes(rows), 9))
        + chunk(b"IEND", b"")
    )


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for size in (16, 48, 128):
        (OUT / f"{size}.png").write_bytes(icon(size))
        print(f"wrote {OUT / f'{size}.png'}")
