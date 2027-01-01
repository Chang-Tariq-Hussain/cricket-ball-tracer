import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent.parent))
from contract import decode, letterbox  # noqa: E402
from dataset import find_samples, prepare, read_labels, split_videos  # noqa: E402
from evaluate import average_precision, match, precision_recall  # noqa: E402


def export(root: Path, videos=4):
    (root / "images").mkdir(parents=True)
    (root / "labels").mkdir()
    for v in range(videos):
        for f in range(3):
            Image.new("RGB", (100, 50)).save(root / "images" / f"v{v}__f{f}.jpg")
            (root / "labels" / f"v{v}__f{f}.txt").write_text("0 0.5 0.5 0.2 0.4\n" if f else "")
    return root


def test_letterbox_pads_below_a_wide_image():
    tensor, scale = letterbox(Image.new("RGB", (200, 100), (255, 0, 0)), 100)
    assert scale == 0.5
    assert tensor[0, 10, 10].tolist() == [255, 0, 0]
    assert tensor[0, 80, 10].tolist() == [114, 114, 114]


def test_decode_maps_back_and_suppresses_overlaps():
    rows = np.array([[[50, 25, 20, 10, 0.9, 1, 0, 0], [51, 25, 20, 10, 0.8, 1, 0, 0],
                      [10, 10, 4, 4, 0.7, 0, 1, 0]]], np.float32)
    found = decode(rows, 0.5, (200, 100), 0.3)
    assert [(round(s, 1), c) for s, c, _ in found] == [(0.9, 0), (0.7, 1)]
    assert found[0][2] == pytest.approx((80, 40, 120, 60))


@pytest.mark.parametrize("line", ["0 0.5 0.5 0.2", "7 0.5 0.5 0.1 0.1", "0 0.99 0.5 0.2 0.2", "0 0.5 0.5 0 0.2", "x"])
def test_bad_labels_are_reported(tmp_path, line):
    path = tmp_path / "a.txt"
    path.write_text(line)
    assert read_labels(path)[1]


def test_split_keeps_each_video_together_and_fills_every_split(tmp_path):
    samples, errors = find_samples([export(tmp_path / "e")])
    assert not errors and len(samples) == 12
    counts = prepare(samples, tmp_path / "out")
    assert sum(counts.values()) == 12 and all(c % 3 == 0 and c for c in counts.values())
    with pytest.raises(ValueError):
        split_videos(["a", "b"])


def test_missing_label_is_an_error(tmp_path):
    root = export(tmp_path / "e")
    (root / "labels" / "v0__f0.txt").unlink()
    assert find_samples([root])[1]


def test_metrics():
    truths = [(0, (0, 0, 10, 10)), (0, (50, 50, 60, 60))]
    results = match([(0.9, 0, (0, 0, 10, 10)), (0.8, 0, (0, 0, 10, 10)), (0.6, 1, (50, 50, 60, 60))], truths)
    assert [c for _, c in results] == [True, False, False]
    assert precision_recall(results, 2, 0.5) == (1 / 3, 0.5)
    assert average_precision(results, 2) == pytest.approx(0.5)
    assert precision_recall([], 0, 0.5) == (None, None)


def test_closer_look_matches_the_app():
    from contract import cut, merge, zoom_regions

    unsure = (0.2, 0, (540.0, 960.0, 552.0, 972.0))
    (left, top, right, bottom), = zoom_regions([unsure], [], (1080, 1920), 640)
    assert (right - left, bottom - top) == (640, 640)
    assert zoom_regions([(0.9, 0, unsure[2])], [], (1080, 1920), 640) == []
    assert len(merge([unsure, (0.7, 0, (542.0, 961.0, 554.0, 973.0))])) == 1
    assert cut((100, 50, 110, 60), (100, 0, 740, 640), (1080, 1920))
