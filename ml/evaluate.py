"""Measure a LiteRT model on labelled images. Numbers come only from what is run.

python evaluate.py --model cricket-ball.tflite --data datasets/cricket --split test
Latency is for THIS computer, not for a phone.
"""
import argparse
import csv
import json
import time
from pathlib import Path

import numpy as np
from PIL import Image

from contract import CLASSES, decode, iou, letterbox
from dataset import read_labels


def match(predictions, truths, iou_threshold=0.5):
    """predictions: [(score, cls, box)] ; truths: [(cls, box)]. Returns [(score, is_correct)]."""
    used, results = set(), []
    for score, cls, box in sorted(predictions, reverse=True):
        best, best_iou = None, iou_threshold
        for index, (truth_cls, truth_box) in enumerate(truths):
            overlap = iou(box, truth_box)
            if index not in used and truth_cls == cls and overlap >= best_iou:
                best, best_iou = index, overlap
        if best is not None:
            used.add(best)
        results.append((score, best is not None))
    return results


def precision_recall(results, total_truths, threshold):
    chosen = [correct for score, correct in results if score >= threshold]
    hits = sum(chosen)
    return (hits / len(chosen) if chosen else None, hits / total_truths if total_truths else None)


def average_precision(results, total_truths):
    """Area under the interpolated precision-recall curve."""
    if not total_truths:
        return None
    hits = np.cumsum([c for _, c in sorted(results, reverse=True)])
    if not len(hits):
        return 0.0
    precision = hits / np.arange(1, len(hits) + 1)
    precision = np.maximum.accumulate(precision[::-1])[::-1]
    recall = hits / total_truths
    return float(np.sum(np.diff(recall, prepend=0) * precision))


# A ball narrower than this share of the image height counts as small.
SMALL = 0.02


def group_report(rows, threshold):
    """rows: (groups, results, truths). Gives precision and recall per group."""
    out = {}
    for name in sorted({g for groups, _, _ in rows for g in groups}):
        results = [r for groups, found, _ in rows if name in groups for r in found]
        total = sum(t for groups, _, t in rows if name in groups)
        precision, recall = precision_recall(results, total, threshold)
        out[name] = {"balls": total, "precision": precision, "recall": recall,
                     "ap50": average_precision(results, total)}
    return out


def main() -> None:
    from ai_edge_litert.interpreter import Interpreter

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", required=True)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--split", default="test")
    parser.add_argument("--threshold", type=float, default=0.3)
    args = parser.parse_args()

    runtime = Interpreter(args.model, num_threads=4)
    runtime.allocate_tensors()
    source, sink = runtime.get_input_details()[0], runtime.get_output_details()[0]
    size = int(source["shape"][1])
    results, total, times, false_on_empty, empty = [], 0, [], 0, 0
    manifest = {}
    if (args.data / "manifest.csv").exists():
        with (args.data / "manifest.csv").open(newline="") as handle:
            manifest = {Path(r["image"]).stem: r for r in csv.DictReader(handle)}
    grouped = []
    for path in sorted((args.data / f"{args.split}2017").glob("*.jpg")):
        image = Image.open(path)
        boxes, errors = read_labels(args.data / "labels" / args.split / f"{path.stem}.txt")
        if errors:
            raise SystemExit("\n".join(errors))
        truths = [(c, ((cx - w / 2) * image.width, (cy - h / 2) * image.height,
                       (cx + w / 2) * image.width, (cy + h / 2) * image.height)) for c, cx, cy, w, h in boxes]
        tensor, scale = letterbox(image, size)
        started = time.perf_counter()
        runtime.set_tensor(source["index"], tensor)
        runtime.invoke()
        output = runtime.get_tensor(sink["index"])
        times.append((time.perf_counter() - started) * 1000)
        predictions = decode(output, scale, image.size, 0.01)
        found = match(predictions, truths)
        results += found
        total += len(truths)
        row = manifest.get(path.stem)
        groups = [f"view: {row['view']}", f"ball: {row['ball']}"] if row else ["not from the app"]
        if truths and all(t[1][3] - t[1][1] < SMALL * image.height for t in truths):
            groups.append("small balls")
        grouped.append((groups, found, len(truths)))
        if not truths:
            empty += 1
            false_on_empty += any(p[0] >= args.threshold for p in predictions)
    if not times:
        raise SystemExit("No images found")
    precision, recall = precision_recall(results, total, args.threshold)
    print(json.dumps({
        "classes": CLASSES, "images": len(times), "balls": total, "threshold": args.threshold,
        "precision": precision, "recall": recall, "ap50": average_precision(results, total),
        "images_without_ball": empty, "images_without_ball_with_false_detection": false_on_empty,
        "median_latency_ms_this_computer": float(np.median(times)),
        "model_megabytes": Path(args.model).stat().st_size / 1e6,
        "groups": group_report(grouped, args.threshold),
    }, indent=2))


if __name__ == "__main__":
    main()
