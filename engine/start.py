"""Run the extension's local native messaging endpoint in the available environment."""

import os
import sys
from pathlib import Path

from runtime import PYTHON, environment

if __name__ == "__main__":
    os.umask(0o077)
    os.execve(
        PYTHON,
        [str(PYTHON), "-EsBu", str(Path(__file__).with_name("host.py")), *sys.argv[1:]],
        environment(),
    )
