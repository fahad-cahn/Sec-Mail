"""Turn the frames recorded by tests/browser/demo.cjs into docs/images/demo.gif.

    powershell -ExecutionPolicy Bypass -File tests\\browser\\run.ps1 demo
    python scripts\\make_demo.py

Needs Pillow (pip install pillow). Frames that look the same are merged, so
the file stays small.
"""
import json
import os
import pathlib
import sys

from PIL import Image, ImageChops

frames_dir = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.environ["TEMP"], "mailcode-browser-test", "shots", "demo"))
target = pathlib.Path(__file__).resolve().parent.parent / "docs" / "images" / "demo.gif"

times = json.loads((frames_dir / "times.json").read_text())
files = sorted(frames_dir.glob("*.png"))
times = times[: len(files)]

kept, lengths = [], []
for index, file in enumerate(files):
    try:
        image = Image.open(file).convert("RGB")
    except OSError:
        continue
    end = times[index + 1] if index + 1 < len(times) else times[index] + 100
    length = max(20, end - times[index])
    if kept and ImageChops.difference(kept[-1], image).getbbox() is None:
        lengths[-1] += length
    else:
        kept.append(image)
        lengths.append(length)

lengths[-1] = max(lengths[-1], 2500)  # rest on the last picture before it starts over
# One set of colours for the whole clip, taken from every picture side by side,
# so Mailcode's small touches of colour stay right.
width, height = kept[0].size
every = Image.new("RGB", (width * len(kept), height))
for index, frame in enumerate(kept):
    every.paste(frame, (index * width, 0))
palette = every.quantize(colors=255, dither=Image.Dither.NONE)
small = [frame.quantize(palette=palette, dither=Image.Dither.NONE) for frame in kept]
small[0].save(target, save_all=True, append_images=small[1:], duration=lengths, loop=0, optimize=True)
print(f"{target}: {len(small)} pictures, {sum(lengths) / 1000:.1f} seconds, {target.stat().st_size // 1024} KB")
