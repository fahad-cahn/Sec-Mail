"""Draw Sec-Mail's icons (the Secfinity logo) without any extra library.

Writes the extension's PNG icons and the .ico file the tray icon uses.

Run:  python scripts/make_icons.py
"""

import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PNG_DIR = ROOT / "extension" / "icons"
ICO_FILE = ROOT / "receiver" / "src" / "mailcode" / "mailcode.ico"
# The two halves of the logo, on a grid of 36. The lower one is the upper one turned around.
UPPER = (117, 55, 214)
LOWER = (92, 39, 179)


def upper(x: float, y: float) -> bool:
    if not (5 <= x <= 35 and 1 <= y <= 17):
        return False
    if x < 13:
        return (x - 13) ** 2 + (y - 9) ** 2 <= 8**2
    if x > 24 and y > 6:
        return (x - 24) ** 2 + (y - 6) ** 2 <= 11**2
    return True


def lower(x: float, y: float) -> bool:
    return upper(36 - x, 36 - y)


def coverage(inside, x: int, y: int, samples: int = 5) -> float:
    """How much of pixel (x, y) the shape covers, for smooth edges."""
    hits = sum(
        inside(x + (i + 0.5) / samples, y + (j + 0.5) / samples)
        for i in range(samples)
        for j in range(samples)
    )
    return hits / samples**2


def pixels(size: int) -> list[list[tuple[int, int, int, int]]]:
    """The icon as rows of (red, green, blue, alpha), top row first."""
    unit = size / 36
    rows = []
    for y in range(size):
        row = []
        for x in range(size):
            top = coverage(lambda px, py: upper(px / unit, py / unit), x, y)
            bottom = coverage(lambda px, py: lower(px / unit, py / unit), x, y)
            row.append((*(UPPER if top >= bottom else LOWER), round(min(1.0, top + bottom) * 255)))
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
