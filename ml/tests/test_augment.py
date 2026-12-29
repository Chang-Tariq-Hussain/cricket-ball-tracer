import json

import numpy as np
import pytest
from PIL import Image

import augment
from dataset import find_samples, prepare, read_manifests, readiness


def export(root, videos=3):
    (root / "images").mkdir(parents=True)
    (root / "labels").mkdir()
    rows = ["image,video,view,ball,frame,time_ms,visible,release_frame,release_x,release_y,class,cx,cy,w,h"]
    for v in range(videos):
        pixels = np.full((360, 640, 3), 90, np.uint8)
        pixels[170:190, 310:330] = 250
        Image.fromarray(pixels).save(root / "images" / f"v{v}__f1.jpg")
        (root / "labels" / f"v{v}__f1.txt").write_text("2 0.500000 0.500000 0.031250 0.055556\n")
        rows.append(f"v{v}__f1.jpg,v{v},batter-end,white-tape,1,33,1,,,,2,0.5,0.5,0.03125,0.055556")
    (root / "manifest.csv").write_text("\n".join(rows))
    return root


def test_boxes_follow_the_ball_through_tilt_resize_and_crop():
    image = np.zeros((360, 640, 3), np.uint8)
    image[150:170, 400:420] = 255
    boxes = [(1, 400.0, 150.0, 420.0, 170.0)]
    rng = np.random.default_rng(3)
    for _ in range(40):
        out, moved = augment.augment(image, boxes, rng)
        assert len(moved) == 1
        _, left, top, right, bottom = moved[0]
        assert 0 <= left < right <= 640 and 0 <= top < bottom <= 360
        # The ball is where the box says: brighter in the box than just around it.
        grey = out.astype(float).mean(axis=2)
        inner = grey[round(top) + 2:round(bottom) - 2, round(left) + 2:round(right) - 2].mean()
        side = round(right - left)
        outer = grey[max(0, round(top) - side):round(bottom) + side, max(0, round(left) - side):round(right) + side]
        assert inner - np.median(outer) > 40


def test_a_sliver_of_ball_is_never_kept():
    boxes = [(1, 620.0, 10.0, 640.0, 30.0)]
    shift = np.float64([[1, 0, 10], [0, 1, 0]])
    assert augment.move_boxes(boxes, shift, 640, 360) is None
    assert augment.move_boxes(boxes, np.float64([[1, 0, 100], [0, 1, 0]]), 640, 360) == []


def test_only_training_images_are_copied_and_the_copies_are_listed(tmp_path):
    samples, errors = find_samples([export(tmp_path / "e")])
    assert not errors
    out = tmp_path / "data"
    prepare(samples, out, manifest=read_manifests([tmp_path / "e"]))
    held = {p: sorted(x.name for x in (out / p).glob("*.jpg")) for p in ("val2017", "test2017")}
    assert augment.run(out, 2) == {"real training images": 1, "augmented copies": 2}
    assert len(list((out / "train2017").glob("*.jpg"))) == 3
    assert all("__aug" in name for name in (out / "augmented.txt").read_text().split())
    coco = json.loads((out / "annotations" / "instances_train2017.json").read_text())
    assert len(coco["images"]) == 3 and len(coco["annotations"]) == 3
    assert {p: sorted(x.name for x in (out / p).glob("*.jpg")) for p in held} == held
    assert "batter-end" in (out / "manifest.csv").read_text()
    with pytest.raises(ValueError, match="already"):
        augment.run(out, 1)


def test_it_says_when_your_own_footage_is_not_enough(tmp_path):
    samples, _ = find_samples([export(tmp_path / "e")])
    warnings = readiness(samples, read_manifests([tmp_path / "e"]))
    assert any("Only 3" in w for w in warnings)
    assert any(w.startswith("bowler-end: 0") for w in warnings)
    assert not any(w.startswith("batter-end") for w in warnings)
