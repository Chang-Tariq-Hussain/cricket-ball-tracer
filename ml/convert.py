"""Convert a YOLOX-Nano checkpoint to the LiteRT file the app imports.

python convert.py --yolox ../YOLOX --checkpoint best_ckpt.pth --size 640 --out cricket-ball.tflite
"""
import argparse
import sys
from pathlib import Path

import numpy as np
import torch
from torch import nn

from contract import CLASSES


def load_model(yolox_dir: str, checkpoint: str, classes: int) -> nn.Module:
    sys.path.insert(0, str(Path(yolox_dir).resolve()))
    from yolox.models import YOLOPAFPN, YOLOX, YOLOXHead

    shape = dict(in_channels=[256, 512, 1024], act="silu", depthwise=True)  # YOLOX-Nano
    model = YOLOX(YOLOPAFPN(0.33, 0.25, **shape), YOLOXHead(classes, 0.25, **shape))
    # Checkpoints are pickles: only load files you trained or downloaded from a source you trust.
    state = torch.load(checkpoint, map_location="cpu", weights_only=False)
    model.load_state_dict(state["model"])
    # YOLOX sets these in its experiment class, not in the module or checkpoint.
    # Without them the model still runs but its predictions are wrong.
    for module in model.modules():
        if isinstance(module, nn.BatchNorm2d):
            module.eps, module.momentum = 1e-3, 0.03
    return model.eval()


class AppInput(nn.Module):
    """YOLOX expects NCHW BGR; the app supplies NHWC RGB."""

    def __init__(self, model: nn.Module):
        super().__init__()
        self.model = model

    def forward(self, x):
        return self.model(x.permute(0, 3, 1, 2).flip(1))


def convert(model: nn.Module, size: int, out: str) -> float:
    """Writes the file and returns the largest output difference from PyTorch."""
    import litert_torch
    from ai_edge_litert.interpreter import Interpreter

    wrapped = AppInput(model).eval()
    sample = torch.rand(1, size, size, 3, generator=torch.Generator().manual_seed(0)) * 255
    with torch.no_grad():
        expected = wrapped(sample).numpy()
    litert_torch.convert(wrapped, (sample,)).export(out)

    runtime = Interpreter(out)
    runtime.allocate_tensors()
    runtime.set_tensor(runtime.get_input_details()[0]["index"], sample.numpy())
    runtime.invoke()
    actual = runtime.get_tensor(runtime.get_output_details()[0]["index"])
    return float(np.abs(actual - expected).max())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--yolox", required=True, help="path to a YOLOX checkout")
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--size", type=int, default=640)
    parser.add_argument("--classes", type=int, default=len(CLASSES), help="3 for cricket balls")
    parser.add_argument("--out", default="cricket-ball.tflite")
    args = parser.parse_args()

    difference = convert(load_model(args.yolox, args.checkpoint, args.classes), args.size, args.out)
    # Box values are in pixels, so allow a small absolute difference.
    if difference > 0.5:
        sys.exit(f"Converted model disagrees with PyTorch (max difference {difference:.3f}). Do not use it.")
    print(f"{args.out}: {Path(args.out).stat().st_size / 1e6:.2f} MB, max difference {difference:.4f}")


if __name__ == "__main__":
    main()
