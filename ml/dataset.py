"""Validate, split and convert datasets exported from the app.

Export layout (one folder per export):
    images/<video>__f<frame>.jpg
    labels/<video>__f<frame>.txt   one "class cx cy w h" line per ball, values 0..1;
                                   an empty file means "checked: no ball"

python dataset.py validate EXPORT [EXPORT ...]
python dataset.py prepare EXPORT [EXPORT ...] --out datasets/cricket
"""
import argparse
import csv
import json
import random
import shutil
import sys
from pathlib import Path

from PIL import Image

from contract import CLASSES, COLOUR_CLASSES

# Written by import_yolo.py: labels in such a folder say "ball" without a colour.
ONE_CLASS_MARKER = "one-class.txt"

SPLITS = ("train", "val", "test")


def read_labels(path: Path):
    """Returns (boxes, errors). Boxes are (class, cx, cy, w, h)."""
    boxes, errors = [], []
    for number, line in enumerate(path.read_text().splitlines(), 1):
        if not line.strip():
            continue
        where = f"{path.name}:{number}"
        parts = line.split()
        try:
            label, values = int(parts[0]), [float(v) for v in parts[1:]]
            cx, cy, w, h = values
        except (ValueError, IndexError):
            errors.append(f"{where}: expected 'class cx cy w h'")
            continue
        known = len(COLOUR_CLASSES) if len(CLASSES) == 1 else len(CLASSES)
        if not 0 <= label < known:
            errors.append(f"{where}: unknown class {label}")
        elif not (w > 0 and h > 0 and cx - w / 2 >= -1e-6 and cy - h / 2 >= -1e-6
                  and cx + w / 2 <= 1 + 1e-6 and cy + h / 2 <= 1 + 1e-6):
            errors.append(f"{where}: box is empty or outside the image")
        else:
            boxes.append((0 if len(CLASSES) == 1 else label, cx, cy, w, h))
    if len(set(boxes)) != len(boxes):
        errors.append(f"{path.name}: duplicate boxes")
    return boxes, errors


def find_samples(exports):
    """Returns ([(video, image, label, boxes)], errors)."""
    samples, errors, seen = [], [], set()
    for root in map(Path, exports):
        if len(CLASSES) > 1 and (root / ONE_CLASS_MARKER).exists():
            errors.append(f"{root}: its labels have no ball colour. Set CRICKET_CLASSES=1.")
            continue
        images = {p.stem: p for p in (root / "images").glob("*.jpg")}
        labels = {p.stem: p for p in (root / "labels").glob("*.txt")}
        errors += [f"{root}: image without label: {s}" for s in sorted(images.keys() - labels.keys())]
        errors += [f"{root}: label without image: {s}" for s in sorted(labels.keys() - images.keys())]
        for stem in sorted(images.keys() & labels.keys()):
            if stem in seen:
                errors.append(f"{root}: {stem} appears in more than one export")
                continue
            seen.add(stem)
            boxes, problems = read_labels(labels[stem])
            errors += problems
            try:
                with Image.open(images[stem]) as image:
                    image.verify()
            except Exception:
                errors.append(f"{root}: unreadable image {images[stem].name}")
                continue
            samples.append((stem.rsplit("__", 1)[0], images[stem], labels[stem], boxes))
    return samples, errors


# A judgement, not a law: with less than this, a new model is unlikely to tell you much.
MIN_OWN_BALLS = 300
MIN_VIDEOS_PER_VIEW = 3


def read_manifests(exports):
    """What the app recorded about each exported image, keyed by image name without extension."""
    rows = {}
    for root in map(Path, exports):
        path = root / "manifest.csv"
        if path.exists():
            with path.open(newline="") as handle:
                for row in csv.DictReader(handle):
                    rows.setdefault(Path(row["image"]).stem, row)
    return rows


def readiness(samples, manifest):
    """Plain warnings about what your own labels do not yet cover."""
    own = [s for s in samples if s[1].stem in manifest]
    if not own:
        return ["No app exports with a manifest: your own footage is not in this dataset."]
    warnings = []
    balls = sum(len(s[3]) for s in own)
    if balls < MIN_OWN_BALLS:
        warnings.append(f"Only {balls} of your own ball boxes; aim for {MIN_OWN_BALLS} or more.")
    for view in ("bowler-end", "batter-end"):
        videos = {s[0] for s in own if manifest[s[1].stem]["view"] == view}
        if len(videos) < MIN_VIDEOS_PER_VIEW:
            warnings.append(f"{view}: {len(videos)} video(s); at least {MIN_VIDEOS_PER_VIEW} are needed to train "
                            "on some and test on others.")
    return warnings


def split_videos(videos, seed=0):
    """Whole videos go to one split: neighbouring frames are near-duplicates."""
    ordered = sorted(set(videos))
    if len(ordered) < 3:
        raise ValueError("Need labelled frames from at least 3 different videos to make train, val and test.")
    random.Random(seed).shuffle(ordered)
    held = max(1, round(len(ordered) * 0.15))
    return {v: "val" if i < held else "test" if i < 2 * held else "train" for i, v in enumerate(ordered)}


def prepare(samples, out: Path, seed=0, manifest=None):
    """Writes the COCO layout YOLOX expects, plus per-split label folders for evaluate.py."""
    assignment = split_videos([s[0] for s in samples], seed)
    if out.exists():
        raise ValueError(f"{out} already exists")
    coco = {s: {"images": [], "annotations": [],
                "categories": [{"id": i + 1, "name": n} for i, n in enumerate(CLASSES)]} for s in SPLITS}
    for video, image, label, boxes in samples:
        split = assignment[video]
        images, labels = out / f"{split}2017", out / "labels" / split
        images.mkdir(parents=True, exist_ok=True)
        labels.mkdir(parents=True, exist_ok=True)
        shutil.copy(image, images / image.name)
        (labels / label.name).write_text("".join(
            f"{cls} {cx:.6f} {cy:.6f} {w:.6f} {h:.6f}\n" for cls, cx, cy, w, h in boxes))
        with Image.open(image) as opened:
            width, height = opened.size
        image_id = len(coco[split]["images"]) + 1
        coco[split]["images"].append({"id": image_id, "file_name": image.name, "width": width, "height": height})
        for cls, cx, cy, w, h in boxes:
            box = [(cx - w / 2) * width, (cy - h / 2) * height, w * width, h * height]
            coco[split]["annotations"].append({
                "id": len(coco[split]["annotations"]) + 1, "image_id": image_id, "category_id": cls + 1,
                "bbox": box, "area": box[2] * box[3], "iscrowd": 0,
            })
    (out / "annotations").mkdir()
    if manifest:
        kept = {s[1].stem for s in samples}
        rows = [{**row, "split": assignment[s[0]]} for s in samples if s[1].stem in manifest
                for row in [manifest[s[1].stem]] if s[1].stem in kept]
        if rows:
            with (out / "manifest.csv").open("w", newline="") as handle:
                writer = csv.DictWriter(handle, fieldnames=list(dict.fromkeys(k for row in rows for k in row)))
                writer.writeheader()
                writer.writerows(rows)
    for split, data in coco.items():
        (out / "annotations" / f"instances_{split}2017.json").write_text(json.dumps(data))
    return {s: len(coco[s]["images"]) for s in SPLITS}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("validate", "prepare"))
    parser.add_argument("exports", nargs="+")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()

    samples, errors = find_samples(args.exports)
    for error in errors:
        print("ERROR", error)
    boxes = [b for s in samples for b in s[3]]
    print(f"{len(samples)} images from {len({s[0] for s in samples})} videos, "
          f"{sum(not s[3] for s in samples)} with no ball")
    print({name: sum(b[0] == i for b in boxes) for i, name in enumerate(CLASSES)})
    if errors or not samples:
        sys.exit(1)
    manifest = read_manifests(args.exports)
    for warning in readiness(samples, manifest):
        print("NOT ENOUGH YET:", warning)
    if args.command == "prepare":
        if not args.out:
            sys.exit("--out is required")
        print(prepare(samples, args.out, args.seed, manifest))


if __name__ == "__main__":
    main()
