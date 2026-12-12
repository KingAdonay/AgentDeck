#!/usr/bin/env python3
"""
Encode the demo GIF from frames recorded by `npm run media:capture`.

    python3 scripts/encode-gif.py                 # defaults below
    python3 scripts/encode-gif.py --width 1440    # smaller GIF

Reads test-results/media/frames.json (timed screencast PNGs) and writes
test-results/media/demo.gif. Requires Pillow and NumPy (`pip install pillow numpy`).

Why the GIF stays sharp and small:
- Frame timing comes from the compositor timestamps, capped at 25 fps.
- One shared palette for every frame (no per-frame color drift), built with
  extra weight on saturated pixels so status-badge and diff colors stay exact.
  No dithering, so text edges stay crisp.
- Compositor redraws add invisible +-3 noise; those pixels are held from the
  previous frame. Frames with a real layout change are taken as-is so nothing
  stale can linger.
- Pixels unchanged since the previous frame are written as transparent, so each
  frame stores only what changed.
The decoded GIF is checked against the intended frames before exiting.
"""
import argparse
import json
import sys
from pathlib import Path

try:
    import numpy as np
    from PIL import Image
except ImportError:
    sys.exit('encode-gif: requires Pillow and NumPy (pip install pillow numpy)')

MIN_FRAME_MS = 40  # 25 fps cap
TAIL_MS = 1500  # hold the last frame before looping
NOISE = 3  # max per-channel delta treated as compositor noise
LAYOUT_CHANGE = 0.02  # fraction of changed pixels that marks a real redraw
TRANSPARENT = 255


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    media = root / 'test-results' / 'media'
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0].strip())
    parser.add_argument('--frames', type=Path, default=media / 'frames.json')
    parser.add_argument('--out', type=Path, default=media / 'demo.gif')
    parser.add_argument('--width', type=int, default=2880, help='output width in px (default: 2x)')
    args = parser.parse_args()

    frames = json.loads(args.frames.read_text())
    if len(frames) < 2:
        sys.exit(f'encode-gif: not enough frames in {args.frames}')

    def load(path: str) -> Image.Image:
        image = Image.open(path).convert('RGB')
        height = round(image.height * args.width / image.width)
        return image.resize((args.width, height), Image.LANCZOS)

    # (file, duration) from compositor timestamps.
    timed = [
        (a['file'], (b['timestamp'] - a['timestamp']) * 1000) for a, b in zip(frames, frames[1:])
    ]
    timed.append((frames[-1]['file'], TAIL_MS))

    # Collapse bursts: each output frame shows the latest image in a >= MIN_FRAME_MS window.
    merged, acc_file, acc_ms = [], None, 0.0
    for file, ms in timed:
        acc_file, acc_ms = file, acc_ms + ms
        if acc_ms >= MIN_FRAME_MS:
            merged.append((acc_file, acc_ms))
            acc_file, acc_ms = None, 0.0
    if acc_file is not None:
        merged.append((acc_file, max(acc_ms, MIN_FRAME_MS)))

    palette = build_palette([load(merged[i][0]) for i in range(0, len(merged), max(1, len(merged) // 16))])

    # Quantize, holding sub-visible noise from the previous frame.
    quantized, durations, prev = [], [], None
    for file, ms in merged:
        cur = np.asarray(load(file)).astype(np.int16)
        if prev is not None:
            delta = np.abs(cur - prev).max(axis=2)
            still = delta <= NOISE
            if (delta > 0).mean() > LAYOUT_CHANGE:
                still = delta == 0
            cur = np.where(still[..., None], prev, cur)
            if still.all():
                durations[-1] += ms
                continue
        image = Image.fromarray(cur.astype(np.uint8), 'RGB')
        quantized.append(np.asarray(image.quantize(palette=palette, dither=Image.Dither.NONE)))
        durations.append(ms)
        prev = cur

    # Delta frames: unchanged pixels become transparent.
    rgb_palette = palette.getpalette()[: 255 * 3] + [0, 0, 0]
    out_frames, last = [], None
    for indices in quantized:
        frame = indices.copy()
        if last is not None:
            frame[indices == last] = TRANSPARENT
        image = Image.fromarray(frame.astype(np.uint8), 'P')
        image.putpalette(rgb_palette)
        out_frames.append(image)
        last = indices

    durations = [max(10, int(round(d / 10) * 10)) for d in durations]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    out_frames[0].save(
        args.out,
        save_all=True,
        append_images=out_frames[1:],
        duration=durations,
        loop=0,
        optimize=False,
        disposal=1,
        transparency=TRANSPARENT,
    )

    verify(args.out, quantized, np.array(rgb_palette).reshape(-1, 3))
    size_mb = args.out.stat().st_size / 1_000_000
    print(f'{args.out}: {len(out_frames)} frames, {sum(durations) / 1000:.1f}s, {size_mb:.1f} MB')


def build_palette(samples: list) -> Image.Image:
    """255-color palette from sampled frames, weighted toward saturated accent colors."""
    width, height = samples[0].size
    montage = Image.new('RGB', (width, height * len(samples)))
    for i, sample in enumerate(samples):
        montage.paste(sample, (0, i * height))
    pixels = np.asarray(montage).reshape(-1, 3).astype(np.int16)
    vivid = pixels[(pixels.max(axis=1) - pixels.min(axis=1)) > 28]
    reps = max(1, int(pixels.shape[0] * 0.45 / max(1, vivid.shape[0])))
    weighted = np.concatenate([pixels, np.tile(vivid, (reps, 1))]).astype(np.uint8)
    cols = 2048
    rows = weighted.shape[0] // cols
    source = Image.fromarray(weighted[: rows * cols].reshape(rows, cols, 3), 'RGB')
    return source.quantize(colors=255, method=Image.Quantize.MEDIANCUT)


def verify(path: Path, quantized: list, palette: np.ndarray) -> None:
    """The decoded GIF must reproduce sampled intended frames exactly."""
    decoded = Image.open(path)
    for i in range(0, len(quantized), max(1, len(quantized) // 25)):
        decoded.seek(i)
        got = np.asarray(decoded.convert('RGB')).astype(int)
        if np.abs(got - palette[quantized[i]]).max() != 0:
            sys.exit(f'encode-gif: frame {i} does not decode as intended')


if __name__ == '__main__':
    main()
