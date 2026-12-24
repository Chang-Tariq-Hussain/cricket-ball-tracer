"""Turn a downloaded YOLO-format ball dataset into the layout dataset.py reads.

    python import_yolo.py DOWNLOAD_FOLDER --out imported

Every class is treated as "ball", so only use it on ball-only datasets, and train
with CRICKET_CLASSES=1.

The source videos of such datasets are usually unknown. To stop near-identical
frames landing in both training and testing, images that look alike are grouped
and each group is kept in one split. This reduces leakage but cannot rule it out:
only your own, separate footage gives an honest test.
"""
import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from dataset import ONE_CLASS_MARKER

SUFFIXES = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
# Bits (of 64) by which two image fingerprints may differ and still count as alike.
ALIKE = 10


def label_for(image: Path):
    """The .txt beside the image, or in the matching labels/ folder."""
    parts = list(image.parts)
    candidates = [image.with_suffix(".txt")]
    for i in range(len(parts) - 2, -1, -1):
        if parts[i].lower() == "images":
            candidates.append(Path(*parts[:i], "labels", *parts[i + 1:]).with_suffix(".txt"))
            break
    return next((c for c in candidates if c.is_file()), None)


def read_boxes(path: Path):
    """Returns (class ids, boxes) or raises ValueError. Outlines become their bounding box."""
    classes, boxes = set(), []
    for line in path.read_text().splitlines():
        if not line.strip():
            continue
        parts = line.split()
        label, values = int(parts[0]), [float(v) for v in parts[1:]]
        if len(values) == 4:
            cx, cy, w, h = values
            left, top, right, bottom = cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2
        elif len(values) >= 6 and len(values) % 2 == 0:
            left, right = min(values[0::2]), max(values[0::2])
            top, bottom = min(values[1::2]), max(values[1::2])
        else:
            raise ValueError("not a YOLO label")
        left, top, right, bottom = (min(1.0, max(0.0, v)) for v in (left, top, right, bottom))
        if right > left and bottom > top:
            classes.add(label)
            box = ((left + right) / 2, (top + bottom) / 2, right - left, bottom - top)
            if box not in boxes:
                boxes.append(box)
        else:
            raise ValueError("empty box")
    return classes, boxes


def fingerprint(image: Image.Image) -> np.ndarray:
    small = np.asarray(image.convert("L").resize((9, 8), Image.BILINEAR), np.int16)
    return (small[:, 1:] > small[:, :-1]).ravel()


def group_alike(prints) -> list:
    """Group number per image; chains of similar images share a group."""
    prints = np.array(prints)
    parent = list(range(len(prints)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i in range(1, len(prints)):
        for j in np.flatnonzero((prints[:i] != prints[i]).sum(axis=1) <= ALIKE):
            parent[root(i)] = root(int(j))
    return [root(i) for i in range(len(prints))]


def convert(source: Path, out: Path) -> dict:
    if out.exists():
        raise ValueError(f"{out} already exists")
    samples, prints, classes = [], [], set()
    skipped = {"no label file": 0, "bad label": 0, "unreadable image": 0, "duplicate": 0}
    seen = set()
    for path in sorted(p for p in source.rglob("*") if p.suffix.lower() in SUFFIXES):
        label = label_for(path)
        if not label:
            # Not the same as "no ball": nobody may have looked at this image.
            skipped["no label file"] += 1
            continue
        try:
            found, boxes = read_boxes(label)
        except ValueError:
            skipped["bad label"] += 1
            continue
        try:
            with Image.open(path) as opened:
                image = opened.convert("RGB")
        except Exception:
            skipped["unreadable image"] += 1
            continue
        pixels = hash((image.size, image.tobytes()))
        if pixels in seen:
            skipped["duplicate"] += 1
            continue
        seen.add(pixels)
        classes |= found
        samples.append((path, boxes))
        prints.append(fingerprint(image))
    if not samples:
        raise ValueError(f"No labelled images found under {source}")

    (out / "images").mkdir(parents=True)
    (out / "labels").mkdir()
    (out / ONE_CLASS_MARKER).write_text("Every box is a ball; colour unknown.\n")
    groups = group_alike(prints)
    for number, ((path, boxes), group) in enumerate(zip(samples, groups)):
        name = f"ext{group}__f{number}"
        with Image.open(path) as opened:
            opened.convert("RGB").save(out / "images" / f"{name}.jpg", quality=95)
        (out / "labels" / f"{name}.txt").write_text(
            "".join("0 {:.6f} {:.6f} {:.6f} {:.6f}\n".format(*box) for box in boxes))
    return {
        "images": len(samples),
        "balls": sum(len(b) for _, b in samples),
        "no ball": sum(not b for _, b in samples),
        "groups": len(set(groups)),
        "largest group": max(groups.count(g) for g in set(groups)),
        "class ids in source": sorted(classes),
        "skipped": skipped,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    try:
        summary = convert(args.source, args.out)
    except ValueError as error:
        sys.exit(str(error))
    for name, value in summary.items():
        print(f"{name}: {value}")
    if len(summary["class ids in source"]) > 1:
        print("WARNING: more than one class id. All were treated as 'ball'; check data.yaml to make sure they are balls.")


if __name__ == "__main__":
    main()
