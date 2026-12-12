"""Turn reference GIFs (flat near-white background) into transparent animated WebPs for a pet skin.

Usage: python -I scripts/cutout.py <src_dir> <out_dir> name1 name2 ...   (reads <src_dir>/<name>.gif)

- Outside background: flood fill from the border within TOL of the corner colour (stops at the outline,
  so white fur inside the cat is kept).
- Enclosed pockets (e.g. between the monocle chain and the cheek): the background is perfectly flat while
  fur is slightly tinted, so enclosed regions within POCKET_TOL of the background colour are removed too.
- Specks smaller than MIN_ISLAND px are dropped. All files share one crop box so the pet never jumps.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

TOL = 18
POCKET_TOL = 3
MIN_POCKET = 30
MIN_ISLAND = 400


def fill_regions(mask: np.ndarray, min_size: int) -> np.ndarray:
    """Return a mask of the connected regions of `mask` that have at least min_size pixels."""
    img = Image.fromarray(mask.astype(np.uint8) * 255)  # 255 = unvisited candidate
    out = np.zeros_like(mask)
    for y, x in np.argwhere(mask):
        if img.getpixel((int(x), int(y))) != 255:
            continue
        ImageDraw.floodfill(img, (int(x), int(y)), 128)  # C-speed fill of this component
        comp = np.asarray(img) == 128
        if comp.sum() >= min_size:
            out |= comp
        img.paste(Image.fromarray(np.where(comp, 1, np.asarray(img)).astype(np.uint8)))
    return out


def cutout(rgb: Image.Image) -> Image.Image:
    a = np.asarray(rgb).astype(np.int16)
    bg = a[0, 0]
    dist = np.abs(a - bg).max(axis=2)
    # outside: pad with a ring of background so one fill from the corner reaches every border pixel
    near = np.pad(dist <= TOL, 1, constant_values=True)
    m = Image.fromarray(near.astype(np.uint8) * 255)
    ImageDraw.floodfill(m, (0, 0), 128)
    outside = (np.asarray(m) == 128)[1:-1, 1:-1]
    pockets = fill_regions((dist <= POCKET_TOL) & ~outside, MIN_POCKET)
    opaque = ~(outside | pockets)
    opaque = fill_regions(opaque, MIN_ISLAND)
    alpha = Image.fromarray(opaque.astype(np.uint8) * 255).filter(ImageFilter.GaussianBlur(0.6))
    out = rgb.convert('RGBA')
    out.putalpha(alpha)
    return out


def main() -> None:
    src, out_dir, names = sys.argv[1], sys.argv[2], sys.argv[3:]
    if src == '--crop':  # second pass: crop already-cut WebPs in out_dir to one shared box (for parallel runs)
        return crop_existing(out_dir, names)
    data = {}
    for n in names:
        im = Image.open(os.path.join(src, n + '.gif'))
        data[n] = []
        for i in range(im.n_frames):
            im.seek(i)
            data[n].append((cutout(im.convert('RGB')), im.info.get('duration', 100)))
        print('cut', n, flush=True)

    save_cropped(data, out_dir)


def save_cropped(data: dict, out_dir: str) -> None:
    boxes = [f.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox() for fr in data.values() for f, _ in fr]
    boxes = [b for b in boxes if b]
    w, h = next(iter(data.values()))[0][0].size
    pad = 4
    box = (max(min(b[0] for b in boxes) - pad, 0), max(min(b[1] for b in boxes) - pad, 0),
           min(max(b[2] for b in boxes) + pad, w), min(max(b[3] for b in boxes) + pad, h))
    print('crop box', box)

    os.makedirs(out_dir, exist_ok=True)
    for n, fr in data.items():
        ims = [f.crop(box) for f, _ in fr]
        path = os.path.join(out_dir, n + '.webp')
        ims[0].save(path, save_all=True, append_images=ims[1:], duration=[d for _, d in fr], loop=0, quality=90, method=6)
        print(n, os.path.getsize(path) // 1024, 'KB')


def crop_existing(out_dir: str, names: list) -> None:
    data = {}
    for n in names:
        im = Image.open(os.path.join(out_dir, n + '.webp'))
        data[n] = []
        for i in range(im.n_frames):
            im.seek(i)
            data[n].append((im.convert('RGBA'), im.info.get('duration', 100)))
    save_cropped(data, out_dir)


if __name__ == '__main__':
    main()
