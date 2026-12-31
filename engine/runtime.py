"""Select a local speech environment without installing software at runtime."""

import os
from pathlib import Path

SHARE = Path.home() / ".local/share"
DATA = SHARE / "selah"
STANDALONE = DATA / "runtime"
STUDY = SHARE / "revelation-reader/narration"


def ready(folder):
    return all((folder / name).is_file() for name in ("base/voice.onnx.json", "venv/bin/python"))


ROOT = STANDALONE if ready(STANDALONE) else STUDY if ready(STUDY) else STANDALONE
PYTHON = ROOT / "venv/bin/python" if ready(ROOT) else Path("/usr/bin/python3")
NEURAL = ready(ROOT)
CLI_PROFILE = "00000000000000000000000000000001"


def environment():
    return {
        **os.environ,
        "OMP_NUM_THREADS": "3",
        "OPENBLAS_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "3",
        "HF_HUB_OFFLINE": "1",
    }
