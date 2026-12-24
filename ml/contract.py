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
        if all(iou(box, other) < nms_iou for _, _, other in kept):
            kept.append((float(scores[i]), int(classes[i]), tuple(float(v) for v in box)))
    return kept
