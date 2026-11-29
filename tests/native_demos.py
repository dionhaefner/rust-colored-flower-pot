"""Execute the native tutorial's Python examples against the installed package."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    subprocess.run(
        [sys.executable, "-m", "rcfp_cli", "demo", "-o", "demo-data"],
        cwd=out,
        check=True,
        timeout=30,
    )
    source = (ROOT / "docs/tutorials/native-demos.md").read_text()
    blocks = re.findall(r"```python\n(.*?)\n```", source, re.DOTALL)
    assert len(blocks) == 5, (
        "native demo Python blocks changed; review expected outputs"
    )
    for code in blocks:
        subprocess.run([sys.executable, "-c", code], cwd=out, check=True, timeout=60)
    outputs = [
        "ndvi.png",
        "stac.png",
        "mosaic.png",
        "model.png",
        "model-lower-gain.png",
        "published.png",
    ]
    for name in outputs:
        with Image.open(out / name) as image:
            assert image.size == (256, 256), name
            assert image.convert("RGBA").getchannel("A").getextrema()[1] > 0, name
    with np.load(out / "mosaic-provenance.npz", allow_pickle=False) as provenance:
        owners = provenance["owners"]
        overlap = provenance["overlap"]
        assert set(np.unique(owners)) == {-1, 0, 1}
        assert overlap.any() and (owners[overlap] == 0).all()
    with (
        Image.open(out / "model.png") as default_gain,
        Image.open(out / "model-lower-gain.png") as lower_gain,
    ):
        assert (
            default_gain.convert("RGBA").getchannel("A").tobytes()
            == lower_gain.convert("RGBA").getchannel("A").tobytes()
        )
        assert ImageChops.difference(
            default_gain.convert("RGB"), lower_gain.convert("RGB")
        ).getbbox()
    report = {"passed": True, "examples": len(blocks), "outputs": outputs}
    (out / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
