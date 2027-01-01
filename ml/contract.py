"""The model contract shared with the Android engine (modules/ball-detector).

Input:  float32 [1, S, S, 3], RGB 0..255, image scaled to fit and placed top-left,
        remaining area filled with 114.
Output: float32 [1, N, 5 + C]: cx, cy, w, h in input pixels, objectness, class scores.
"""
import os

import cv2
import numpy as np
from PIL import Image

COLOUR_CLASSES = ("tennis-ball", "red-ball", "white-ball")
# CRICKET_CLASSES=1 trains a single "ball" class, for datasets that do not say what colour it is.
CLASSES = ("cricket-ball",) if os.environ.get("CRICKET_CLASSES") == "1" else COLOUR_CLASSES
PAD = 114.0


def letterbox(image: Image.Image, size: int):
    image = image.convert("RGB")
    scale = min(size / image.width, size / image.height)
    width, height = max(1, round(image.width * scale)), max(1, round(image.height * scale))
    canvas = np.full((size, size, 3), PAD, np.float32)
    # Plain bilinear, matching YOLOX training and Android's filtered scaling.
    canvas[:height, :width] = cv2.resize(np.asarray(image), (width, height), interpolation=cv2.INTER_LINEAR)
    return canvas[None], scale


def iou(a, b) -> float:
    """Boxes are (left, top, right, bottom)."""
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    if width <= 0 or height <= 0:
        return 0.0
    overlap = width * height
    return overlap / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - overlap)


def same_object(a, b) -> bool:
    """Two boxes for one object; the same rule as the app (Detections.same, zoom.ts)."""
    if iou(a, b) >= 0.45:
        return True
    area_a, area_b = (a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])
    small = min(area_a, area_b)
    if small < 0.3 * max(area_a, area_b):
        return False
    width = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    height = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    if width * height >= 0.7 * small:
        return True
    side = min(a[2] - a[0], a[3] - a[1], b[2] - b[0], b[3] - b[1])
    return ((a[0] + a[2] - b[0] - b[2]) / 2) ** 2 + ((a[1] + a[3] - b[1] - b[3]) / 2) ** 2 < (0.35 * side) ** 2


def merge(predictions, limit=20):
    kept = []
    for prediction in sorted(predictions, reverse=True):
        if len(kept) < limit and not any(same_object(prediction[2], k[2]) for k in kept):
            kept.append(prediction)
    return kept


def zoom_regions(found, previous, image_size, input_size):
    """Where the app looks again (src/features/detection/zoom.ts), as pixel boxes."""
    width, height = image_size
    side = min(input_size, max(width, height) / 2)
    w, h = min(side, width), min(side, height)
    sure = any(p[0] >= 0.6 for p in found)
    seeds = sorted((p for p in found if p[0] < 0.6), reverse=True)[:2]
    seeds += sorted((p for p in previous if p[0] >= 0.15 and not sure), reverse=True)[:2]
    regions = []
    for _, _, box in seeds:
        x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
        if any(abs(x - (r[0] + r[2]) / 2) < w / 4 and abs(y - (r[1] + r[3]) / 2) < h / 4 for r in regions):
            continue
        left, top = min(width - w, max(0, x - w / 2)), min(height - h, max(0, y - h / 2))
        regions.append((int(left), int(top), int(left) + int(w), int(top) + int(h)))
        if len(regions) == 3:
            break
    return regions


def cut(box, region, image_size) -> bool:
    """A box running into a crop edge that is inside the image is probably cut off."""
    return ((region[0] > 0 and box[0] <= region[0] + 1) or (region[1] > 0 and box[1] <= region[1] + 1)
            or (region[2] < image_size[0] and box[2] >= region[2] - 1)
            or (region[3] < image_size[1] and box[3] >= region[3] - 1))


def decode(output: np.ndarray, scale: float, image_size, threshold: float, nms_iou=0.45, limit=20):
    """Returns [(score, class_index, (left, top, right, bottom))] in original image pixels."""
    rows = output.reshape(-1, output.shape[-1])
    classes = rows[:, 5:].argmax(axis=1)
    scores = rows[:, 4] * rows[np.arange(len(rows)), 5 + classes]
    kept = []
    for i in np.argsort(-scores):
        if scores[i] < threshold or len(kept) >= limit:
            break
        cx, cy, w, h = rows[i, :4] / scale
        box = (
            max(0.0, cx - w / 2), max(0.0, cy - h / 2),
            min(image_size[0], cx + w / 2), min(image_size[1], cy + h / 2),
        )
        if box[2] <= box[0] or box[3] <= box[1]:
            continue
        if not any(iou(box, other) >= nms_iou or same_object(box, other) for _, _, other in kept):
            kept.append((float(scores[i]), int(classes[i]), tuple(float(v) for v in box)))
    return kept
