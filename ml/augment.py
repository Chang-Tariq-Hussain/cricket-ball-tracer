"""Add altered copies of TRAINING images to a dataset made by `dataset.py prepare`.

    python augment.py datasets/cricket --copies 2

The copies imitate light, blur, size, framing, slight tilt, colour and compression
changes. They do not imitate a different camera position: only real footage does.
Copies are named <image>__aug<n> and listed in augmented.txt, so they stay apart
from real frames. Validation and test images are never touched.

YOLOX already applies mosaic, scaling, flips and colour jitter while training;
this mainly adds the blur, exposure and compression it lacks.
"""
import argparse
import io
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

MARK = "__aug"
# A ball smaller than this after resizing is no longer a usable example.
MIN_PIXELS = 3.0
# A blur longer than this share of the smallest ball would wipe it out.
BLUR_SHARE = 0.8


def motion_blur(pixels, length, angle):
    kernel = np.zeros((length, length), np.float32)
    kernel[length // 2, :] = 1
    turn = cv2.getRotationMatrix2D(((length - 1) / 2, (length - 1) / 2), angle, 1)
    kernel = cv2.warpAffine(kernel, turn, (length, length))
    return cv2.filter2D(pixels, -1, kernel / kernel.sum())


def move_boxes(boxes, matrix, width, height):
    """boxes: (class, left, top, right, bottom) in pixels. The ball is round, so its
    box is moved by its centre and scaled, not stretched around rotated corners."""
    scale = float(np.hypot(matrix[0, 0], matrix[0, 1]))
    moved = []
    for cls, left, top, right, bottom in boxes:
        cx, cy = matrix @ np.array([(left + right) / 2, (top + bottom) / 2, 1.0])
        w, h = (right - left) * scale, (bottom - top) * scale
        visible_w = min(width, cx + w / 2) - max(0.0, cx - w / 2)
        visible_h = min(height, cy + h / 2) - max(0.0, cy - h / 2)
        inside = max(0.0, visible_w) * max(0.0, visible_h) / (w * h)
        if inside == 0:
            continue  # Cropped right away: there is no ball to label.
        if inside < 0.8 or min(visible_w, visible_h) < MIN_PIXELS:
            return None  # A sliver of ball would be a misleading example.
        moved.append((cls, max(0.0, cx - w / 2), max(0.0, cy - h / 2), min(width, cx + w / 2), min(height, cy + h / 2)))
    return moved


def augment(image: np.ndarray, boxes, rng: np.random.Generator):
    """image: RGB uint8. Returns (image, boxes), boxes in pixels."""
    height, width = image.shape[:2]
    # Framing: moderate tilt, resize and shift, i.e. scaling and random cropping.
    moved = None
    for _ in range(10):
        matrix = cv2.getRotationMatrix2D((width / 2, height / 2), rng.uniform(-5, 5), rng.uniform(0.8, 1.35))
        matrix[:, 2] += rng.uniform(-0.1, 0.1, 2) * (width, height)
        moved = move_boxes(boxes, matrix, width, height)
        if moved is not None and (moved or not boxes):
            break
    else:
        moved = None
    if moved is None:
        matrix, moved = np.float64([[1, 0, 0], [0, 1, 0]]), list(boxes)
    out = cv2.warpAffine(image, matrix, (width, height), borderValue=(114, 114, 114))

    # Colour: a small hue shift only, so red never turns into yellow.
    hsv = cv2.cvtColor(out, cv2.COLOR_RGB2HSV).astype(np.int16)
    hsv[..., 0] = (hsv[..., 0] + int(rng.integers(-4, 5))) % 180
    hsv[..., 1] = np.clip(hsv[..., 1] * rng.uniform(0.75, 1.25), 0, 255)
    out = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2RGB).astype(np.float32)

    # Exposure (gamma), contrast and brightness.
    out = 255 * (out / 255) ** rng.uniform(0.7, 1.5)
    out = np.clip((out - 127.5) * rng.uniform(0.75, 1.25) + 127.5 + rng.uniform(-25, 25), 0, 255).astype(np.uint8)

    # One kind of blur at most, sized to the ball.
    smallest = min((min(b[3] - b[1], b[4] - b[2]) for b in moved), default=12.0)
    longest = int(max(0.0, smallest * BLUR_SHARE))
    choice = rng.random()
    if choice < 0.35 and longest >= 3:
        out = motion_blur(out, int(rng.integers(3, min(longest, 25) + 1)), rng.uniform(0, 180))
    elif choice < 0.55 and smallest >= 6:
        out = cv2.GaussianBlur(out, (0, 0), rng.uniform(0.3, min(2.0, smallest / 6)))

    packed = io.BytesIO()
    Image.fromarray(out).save(packed, "JPEG", quality=int(rng.integers(35, 85)))
    return np.asarray(Image.open(packed).convert("RGB")), moved


def run(data: Path, copies: int, seed: int = 0) -> dict:
    record = data / "augmented.txt"
    if record.exists():
        raise ValueError(f"{data} has already been augmented")
    annotation_file = data / "annotations" / "instances_train2017.json"
    coco = json.loads(annotation_file.read_text())
    rng = np.random.default_rng(seed)
    originals = list(coco["images"])
    boxes_of = {}
    for a in coco["annotations"]:
        boxes_of.setdefault(a["image_id"], []).append(a)
    image_id = max((i["id"] for i in coco["images"]), default=0)
    box_id = max((a["id"] for a in coco["annotations"]), default=0)
    made = []
    for entry in originals:
        path = data / "train2017" / entry["file_name"]
        image = np.asarray(Image.open(path).convert("RGB"))
        boxes = [(a["category_id"], a["bbox"][0], a["bbox"][1], a["bbox"][0] + a["bbox"][2], a["bbox"][1] + a["bbox"][3])
                 for a in boxes_of.get(entry["id"], [])]
        for n in range(1, copies + 1):
            out, moved = augment(image, boxes, rng)
            name = f"{path.stem}{MARK}{n}.jpg"
            Image.fromarray(out).save(data / "train2017" / name, quality=95)
            image_id += 1
            coco["images"].append({"id": image_id, "file_name": name, "width": entry["width"], "height": entry["height"]})
            lines = []
            for cls, left, top, right, bottom in moved:
                box_id += 1
                w, h = float(right - left), float(bottom - top)
                coco["annotations"].append({"id": box_id, "image_id": image_id, "category_id": cls,
                                            "bbox": [float(left), float(top), w, h], "area": w * h, "iscrowd": 0})
                lines.append(f"{cls - 1} {(left + w / 2) / entry['width']:.6f} {(top + h / 2) / entry['height']:.6f} "
                             f"{w / entry['width']:.6f} {h / entry['height']:.6f}\n")
            (data / "labels" / "train" / f"{path.stem}{MARK}{n}.txt").write_text("".join(lines))
            made.append(name)
    annotation_file.write_text(json.dumps(coco))
    record.write_text("".join(f"{m}\n" for m in made))
    return {"real training images": len(originals), "augmented copies": len(made)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("data", type=Path)
    parser.add_argument("--copies", type=int, default=2)
    parser.add_argument("--seed", type=int, default=0)
    args = parser.parse_args()
    try:
        print(run(args.data, args.copies, args.seed))
    except (ValueError, FileNotFoundError) as error:
        sys.exit(str(error))


if __name__ == "__main__":
    main()
