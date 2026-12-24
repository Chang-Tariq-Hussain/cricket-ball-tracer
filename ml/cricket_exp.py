"""YOLOX-Nano experiment for cricket balls. Used by train_colab.ipynb.

CRICKET_DATA points at the folder written by `dataset.py prepare`.
"""
import os

from torch import nn
from yolox.exp import Exp as BaseExp

from contract import CLASSES


class Exp(BaseExp):
    def __init__(self):
        super().__init__()
        self.exp_name = "cricket_nano"
        self.output_dir = os.environ.get("CRICKET_OUTPUT", self.output_dir)
        self.depth, self.width = 0.33, 0.25
        self.num_classes = len(CLASSES)
        self.data_dir = os.environ.get("CRICKET_DATA", "datasets/cricket")
        # 640 rather than Nano's usual 416: the ball is small.
        self.input_size = self.test_size = (640, 640)
        self.random_size = (16, 24)
        self.mosaic_scale = (0.5, 1.5)
        self.enable_mixup = False
        self.max_epoch = int(os.environ.get("CRICKET_EPOCHS", "100"))
        self.no_aug_epochs = max(1, self.max_epoch // 7)
        self.warmup_epochs = min(5, max(1, self.max_epoch // 10))
        self.eval_interval = 5
        self.data_num_workers = 2

    def get_model(self):
        """Nano uses depthwise convolutions, which the base class does not build."""
        if "model" not in self.__dict__:
            from yolox.models import YOLOPAFPN, YOLOX, YOLOXHead

            shape = dict(in_channels=[256, 512, 1024], act=self.act, depthwise=True)
            self.model = YOLOX(YOLOPAFPN(self.depth, self.width, **shape), YOLOXHead(self.num_classes, self.width, **shape))
        for module in self.model.modules():
            if isinstance(module, nn.BatchNorm2d):
                module.eps, module.momentum = 1e-3, 0.03
        self.model.head.initialize_biases(1e-2)
        return self.model
