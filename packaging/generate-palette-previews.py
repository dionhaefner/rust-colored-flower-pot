"""Sample the bundled RGBA palettes for the browser color picker."""

import json
from pathlib import Path

import numpy as np

ASSETS = Path(__file__).resolve().parents[1] / "src/assets"


def main():
    spec = json.loads((ASSETS / "swagger.json").read_text())
    names = next(
        parameter["schema"]["enum"]
        for parameter in spec["paths"]["/colormap"]["get"]["parameters"]
        if parameter["name"] == "colormap"
    )
    ramps = {}
    for name in sorted({name for name in names if name}):
        colors = np.load(ASSETS / "cmaps" / f"{name}_rgba.npy")
        indices = np.linspace(0, len(colors) - 1, 16, dtype=int)
        ramps[name] = colors[indices].tobytes().hex()
    (ASSETS / "client/palette-previews.json").write_text(
        json.dumps(ramps, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
