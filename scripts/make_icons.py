"""Draw Mailcode's icons (an M whose middle is an envelope flap) without any extra library.

Writes the extension's PNG icons and the .ico file the tray icon uses.

Run:  python scripts/make_icons.py
"""

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PNG_DIR = ROOT / "extension" / "icons"
ICO_FILE = ROOT / "receiver" / "src" / "mailcode" / "mailcode.ico"
INK = (17, 17, 19)
WHITE = (255, 255, 255)
# The flap of the envelope: the soft light Mailcode shows when mail is moving.
LIGHT = ((139, 108, 255), (58, 160, 255), (43, 214, 180))

# The mark is an M whose middle is an envelope's flap, on a grid of 24.
SIDES = (((6.4, 17.3), (6.4, 7.4)), ((17.6, 17.3), (17.6, 7.4)))
FLAP = (((6.4, 7.4), (12.0, 13.4)), ((12.0, 13.4), (17.6, 7.4)))


def coverage(inside, x: int, y: int, samples: int = 5) -> float:
    """How much of pixel (x, y) the shape covers, for smooth edges."""
    hits = sum(
        inside(x + (i + 0.5) / samples, y + (j + 0.5) / samples)
        for i in range(samples)
        for j in range(samples)
    )
    return hits / samples**2


def from_line(px: float, py: float, line) -> float:
    """The distance from a point to a line with two ends."""
    (ax, ay), (bx, by) = line
    along = max(0.0, min(1.0, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
    return ((px - ax - along * (bx - ax)) ** 2 + (py - ay - along * (by - ay)) ** 2) ** 0.5


def light(part: float) -> tuple[int, int, int]:
    """The colour at `part` (0 to 1) of the way across the flap."""
    place = max(0.0, min(0.9999, part)) * (len(LIGHT) - 1)
    first, rest = int(place), place - int(place)
    return tuple(round(a + (b - a) * rest) for a, b in zip(LIGHT[first], LIGHT[first + 1]))


def mix(under, over, amount: float):
    return tuple(round(u + (o - u) * amount) for u, o in zip(under, over))


def pixels(size: int) -> list[list[tuple[int, int, int, int]]]:
    """The icon as rows of (red, green, blue, alpha), top row first."""
    unit = size / 24
    radius = size * 0.27
    half = (1.5 if size <= 24 else 1.25) * unit  # a little bolder where it is tiny

    def tile(px, py):
        cx = min(max(px, radius), size - radius)
        cy = min(max(py, radius), size - radius)
        return (px - cx) ** 2 + (py - cy) ** 2 <= radius**2

    def near(lines):
        return lambda px, py: any(from_line(px / unit, py / unit, line) * unit <= half for line in lines)

    sides, flap = near(SIDES), near(FLAP)
    rows = []
    for y in range(size):
        row = []
        for x in range(size):
            colour = mix(INK, light(((x + 0.5) / unit - 5.2) / 13.6), coverage(flap, x, y))
            colour = mix(colour, WHITE, coverage(sides, x, y))
            row.append((*colour, round(coverage(tile, x, y) * 255)))
        rows.append(row)
    return rows


def png(size: int) -> bytes:
    raw = bytearray()
    for row in pixels(size):
        raw.append(0)
        for pixel in row:
            raw += bytes(pixel)

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def ico(sizes: tuple[int, ...]) -> bytes:
    """A Windows icon file holding one picture per size, in the plain format every Windows reads."""
    images = []
    for size in sizes:
        rows = pixels(size)
        colour = b"".join(bytes((b, g, r, a)) for row in reversed(rows) for (r, g, b, a) in row)
        mask = bytes(((size + 31) // 32) * 4) * size  # all zero: transparency comes from the alpha values
        header = struct.pack("<IiiHHIIiiII", 40, size, size * 2, 1, 32, 0, len(colour) + len(mask), 0, 0, 0, 0)
        images.append(header + colour + mask)

    out = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    for size, image in zip(sizes, images):
        out += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(image), offset)
        offset += len(image)
    return out + b"".join(images)


if __name__ == "__main__":
    PNG_DIR.mkdir(parents=True, exist_ok=True)
    for size in (16, 48, 128):
        (PNG_DIR / f"{size}.png").write_bytes(png(size))
        print(f"wrote {PNG_DIR / f'{size}.png'}")
    ICO_FILE.write_bytes(ico((16, 24, 32, 48)))
    print(f"wrote {ICO_FILE}")
