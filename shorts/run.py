"""Run only the packaged renderer, even from a workspace containing Python modules."""
import runpy
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
runpy.run_module("shorts.studio", run_name="__main__")
