import importlib
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import contract
import dataset
import import_yolo


def picture(path, seed):
    path.parent.mkdir(parents=True, exist_ok=True)
    noise = np.random.default_rng(seed).integers(0, 255, (8, 9, 3), np.uint8)
    Image.fromarray(noise).resize((90, 80), Image.NEAREST).save(path)


def test_imports_splits_and_keeps_colourless_labels_apart(tmp_path, monkeypatch):
    source = tmp_path / "kaggle"
    for seed in range(4):
        picture(source / "train" / "images" / f"{seed}.png", seed)
        labels = source / "train" / "labels"
        labels.mkdir(exist_ok=True)
        (labels / f"{seed}.txt").write_text("" if seed == 3 else "0 0.5 0.5 0.2 0.2\n")
    picture(source / "train" / "images" / "unlabelled.png", 9)
    picture(source / "valid" / "images" / "copy.png", 0)  # same picture as 0.png
    (source / "valid" / "labels").mkdir()
    (source / "valid" / "labels" / "copy.txt").write_text("0 0.5 0.5 0.2 0.2\n")

    summary = import_yolo.convert(source, tmp_path / "out")
    assert (summary["images"], summary["balls"], summary["no ball"], summary["groups"]) == (4, 3, 1, 4)
    assert summary["skipped"] == {"no label file": 1, "bad label": 0, "unreadable image": 0, "duplicate": 1}

    # With colour classes, "0" would be read as tennis ball, so it is refused.
    samples, errors = dataset.find_samples([tmp_path / "out"])
    assert not samples and "CRICKET_CLASSES=1" in errors[0]

    monkeypatch.setenv("CRICKET_CLASSES", "1")
    importlib.reload(contract)
    importlib.reload(dataset)
    try:
        samples, errors = dataset.find_samples([tmp_path / "out"])
        assert not errors and len(samples) == 4
        assert sum(dataset.prepare(samples, tmp_path / "data").values()) == 4
        assert dataset.read_labels(write(tmp_path / "red.txt", "1 0.5 0.5 0.1 0.1"))[0][0][0] == 0
    finally:
        monkeypatch.delenv("CRICKET_CLASSES")
        importlib.reload(contract)
        importlib.reload(dataset)


def write(path, text):
    path.write_text(text)
    return path


def test_similar_frames_share_a_group_and_outlines_become_boxes(tmp_path):
    base = np.arange(64) % 2 == 0
    near = base.copy()
    near[:5] = ~near[:5]
    first, second, other = import_yolo.group_alike([base, near, ~base])
    assert first == second != other
    _, boxes = import_yolo.read_boxes(write(tmp_path / "a.txt", "0 0.1 0.2 0.3 0.2 0.3 0.6"))
    assert np.allclose(boxes[0], (0.2, 0.4, 0.2, 0.4))
