"""Build self-contained SVGs from the feature demos' renders and counters."""

from __future__ import annotations

import json
from base64 import b64encode
from html import escape
from urllib.parse import urlencode

import numpy as np
import rcfp

WIDTH = 800
WEST = "#246784"
EAST = "#e9aa5c"

STYLES = """
    text { fill: #173631; font: 20px system-ui, sans-serif; }
    .heading { font-size: 25px; font-weight: 700; }
    .emphasis { fill: #115c55; font-weight: 700; }
    .muted { fill: #47615e; font-size: 17px; }
    .code { font: 17px ui-monospace, monospace; }
    .json { font: 16px ui-monospace, monospace; }
    .rule { stroke: #c8d9d5; stroke-width: 1.5; }
    .connector { fill: none; stroke: #2c7269; stroke-width: 2.5; }
    .panel { fill: #fff; stroke: #d1dfdc; stroke-width: 1.5; }
    .map { fill: #e8efec; }
    .accent { fill: #e2f1ed; }
    .warning { fill: #fff0e4; }
"""


def text(x, y, value, style="", anchor="start"):
    return (
        f'<text x="{x}" y="{y}" class="{style}" text-anchor="{anchor}">'
        f"{escape(str(value))}</text>"
    )


def json_lines(x, y, payload):
    return [
        f'<text x="{x}" y="{y + index * 20}" class="json" xml:space="preserve">'
        f"{escape(line)}</text>"
        for index, line in enumerate(json.dumps(payload, indent=2).splitlines())
    ]


def box(x, y, width, height, style):
    return (
        f'<rect x="{x}" y="{y}" width="{width}" height="{height}" '
        f'rx="12" class="{style}"/>'
    )


def rule(x1, y1, x2, y2):
    return f'<path d="M{x1} {y1}L{x2} {y2}" class="rule"/>'


def arrow(x1, y1, x2, y2):
    return (
        f'<path d="M{x1} {y1}L{x2} {y2}" class="connector" marker-end="url(#arrow)"/>'
    )


def png(path, x, y, width, height):
    data = b64encode(path.read_bytes()).decode("ascii")
    return (
        f'<image x="{x}" y="{y}" width="{width}" height="{height}" '
        f'href="data:image/png;base64,{data}"/>'
    )


def save_svg(path, title, description, height, elements, definitions=""):
    body = "\n  ".join(elements)
    if definitions:
        definitions = f"\n    {definitions}"
    path.write_text(
        f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {height}" role="img" aria-labelledby="title description">
  <title id="title">{escape(title)}</title>
  <desc id="description">{escape(description)}</desc>
  <style>{STYLES}  </style>
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M1 1l8 4-8 4" fill="none" stroke="#2c7269" stroke-width="1.7"/>
    </marker>{definitions}
  </defs>
  <rect width="{WIDTH}" height="{height}" rx="20" fill="#f2f7f5"/>
  {body}
</svg>
""",
        encoding="utf-8",
    )


def viridis_definition(app):
    params = urlencode(
        {"colormap": "viridis", "stretch_range": "[0,1]", "num_values": 33}
    )
    status, _, body, _, _ = app.request("GET", "/colormap?" + params)
    assert status == 200
    stops = []
    for entry in json.loads(body)["colormap"]:
        red, green, blue, _ = entry["rgba"]
        stops.append(
            f'<stop offset="{entry["value"]}" stop-color="#{red:02x}{green:02x}{blue:02x}"/>'
        )
    return '<linearGradient id="viridis">' + "".join(stops) + "</linearGradient>"


def legend(x, y, width, low, high):
    return [
        f'<rect x="{x}" y="{y}" width="{width}" height="12" rx="3" fill="url(#viridis)"/>',
        text(x, y + 33, low, "muted"),
        text(x + width, y + 33, high, "muted", "end"),
    ]


def comparison_map(x, y, title, detail, preview):
    return [
        box(x, y, 356, 346, "panel"),
        text(x + 20, y + 36, title, "heading"),
        text(x + 20, y + 62, detail, "code"),
        box(x + 66, y + 78, 224, 224, "map"),
        png(preview, x + 66, y + 78, 224, 224),
    ]


def explorer(assets, renders, palette):
    save_svg(
        assets / "explorer-rendering.svg",
        "One scene in natural color and NDVI",
        "The same extent and acquisition are used for RGB and the NDVI expression. The NDVI scale runs from minus one to one.",
        421,
        [
            *comparison_map(
                24, 20, "Natural color", "Red + green + blue  /rgb", renders / "rgb.png"
            ),
            *comparison_map(
                420, 20, "NDVI", "Near-infrared + red  /compute", renders / "ndvi.png"
            ),
            text(44, 350, "Visible bands mapped to RGB channels", "muted"),
            text(440, 350, "NDVI", "muted"),
            *legend(502, 328, 246, "−1", "+1"),
            text(
                400,
                398,
                "Same Sentinel-2 acquisition and map extent",
                "muted",
                "middle",
            ),
        ],
        palette,
    )


def stored_expression(assets, examples):
    save_svg(
        assets / "stored-expression.svg",
        "A saved expression becomes a dataset key",
        "Red and near-infrared keys feed a stored NDVI formula. The catalog exposes lagoon slash ndvi through singleband with the saved default colors.",
        338,
        [
            box(24, 24, 348, 290, "panel"),
            box(428, 24, 348, 290, "panel"),
            text(44, 64, "Save the expression", "heading"),
            box(44, 86, 141, 40, "map"),
            text(57, 112, "lagoon / red", "code"),
            box(195, 86, 141, 40, "map"),
            text(208, 112, "lagoon / nir", "code"),
            '<path d="M114 128v10h152v-10" class="connector"/>',
            arrow(190, 138, 190, 154),
            box(44, 160, 308, 114, "accent"),
            text(62, 193, "(nir − red) / (nir + red)", "code"),
            text(62, 221, "Viridis on a −1 to +1 range", "muted"),
            text(62, 250, "Saved in native SQLite", "emphasis"),
            arrow(378, 170, 422, 170),
            text(448, 64, "A discoverable layer", "heading"),
            text(448, 97, "lagoon / ndvi", "code"),
            text(448, 124, "GET /singleband/…", "code"),
            box(530, 137, 166, 166, "map"),
            png(examples / "ndvi.png", 530, 137, 166, 166),
        ],
    )


def stac_discovery(assets, examples):
    item = json.loads((examples / "demo-data/data/lagoon-stac.json").read_text())
    asset_key = "red"
    datetime = item["properties"]["datetime"]
    excerpt = {
        "type": item["type"],
        "id": item["id"],
        "collection": item["collection"],
        "properties": {"datetime": datetime},
        "assets": {asset_key: {"href": item["assets"][asset_key]["href"]}},
    }
    keys = (item["collection"], datetime, item["id"], asset_key)
    save_svg(
        assets / "stac-discovery.svg",
        "STAC Item JSON becomes catalog keys",
        "An excerpt from the STAC Item shows its ID, collection, datetime and nested red asset. RCFP uses these values, in collection, datetime, item and asset order, to address the singleband preview.",
        396,
        [
            box(24, 22, 416, 352, "panel"),
            box(480, 22, 296, 352, "panel"),
            text(44, 60, "STAC Item JSON", "heading"),
            text(44, 85, "Excerpt from lagoon-stac.json", "muted"),
            *json_lines(44, 110, excerpt),
            arrow(445, 184, 474, 184),
            text(500, 60, "Catalog keys", "heading"),
            text(500, 85, "Listed by /datasets, in URI order", "muted"),
            *(
                text(500, 115 + index * 23, key, "code")
                for index, key in enumerate(keys)
            ),
            box(563, 198, 130, 130, "map"),
            png(examples / "stac.png", 563, 198, 130, 130),
            text(628, 355, "Preview from /singleband", "muted", "middle"),
        ],
    )


def mask_path(mask):
    # Emit horizontal runs so the vector shapes preserve exact pixel ownership.
    runs = []
    for y, row in enumerate(mask):
        edges = np.flatnonzero(np.diff(row, prepend=False, append=False))
        for start, end in zip(edges[::2], edges[1::2], strict=True):
            width = end - start
            runs.append(f"M{start} {y}h{width}v1h-{width}z")
    return "".join(runs)


def mosaic(assets, examples):
    with np.load(examples / "mosaic-provenance.npz", allow_pickle=False) as data:
        owners = data["owners"]
        overlap = data["overlap"]
    assert owners.shape == overlap.shape == (256, 256)
    pattern = """
    <pattern id="overlap" width="8" height="8" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
      <path d="M0 0v8" stroke="#fff" stroke-width="3" opacity=".75"/>
    </pattern>"""
    elements = [
        box(24, 20, 356, 346, "panel"),
        box(420, 20, 356, 346, "panel"),
        text(44, 58, "Combined render", "heading"),
        text(440, 58, "Source of each pixel", "heading"),
        box(74, 73, 256, 256, "map"),
        png(examples / "mosaic.png", 74, 73, 256, 256),
        box(470, 73, 256, 256, "map"),
        '<g transform="translate(470 73)" shape-rendering="crispEdges">',
        f'<path fill="{WEST}" d="{mask_path(owners == 0)}"/>',
        f'<path fill="{EAST}" d="{mask_path(owners == 1)}"/>',
        "</g>",
        f'<path transform="translate(470 73)" fill="url(#overlap)" d="{mask_path(overlap)}"/>',
        text(202, 350, "One grid across both GeoTIFFs", "muted", "middle"),
    ]
    for x, color, label in (
        (442, WEST, "West"),
        (529, EAST, "East"),
        (614, WEST, "Overlap"),
    ):
        elements += [
            f'<rect x="{x}" y="335" width="18" height="18" rx="3" fill="{color}"/>'
        ]
        if label == "Overlap":
            elements.append(
                f'<rect x="{x}" y="335" width="18" height="18" rx="3" fill="url(#overlap)"/>'
            )
        elements.append(text(x + 25, 350, label, "muted"))
    elements.append(
        text(
            400,
            396,
            "First valid wins. West is listed first and supplies the hatched overlap.",
            "muted",
            "middle",
        )
    )
    save_svg(
        assets / "mosaic-ownership.svg",
        "One mosaic and a per-pixel source map",
        "The two maps use the same grid. West supplies the blue area and the hatched overlap. East supplies the orange area. Pale margins have no data.",
        419,
        elements,
        pattern,
    )


def model(assets, examples, palette):
    save_svg(
        assets / "model-parameters.svg",
        "Serve your own Python function as a map layer",
        "RCFP calls the Python function you register and renders its returned value grid and validity mask. In this example, the function uses red and near-infrared bands and an example weather factor to calculate vegetation scores.",
        491,
        [
            box(24, 20, 752, 109, "accent"),
            text(44, 57, "You supply the Python function", "heading"),
            text(
                44, 85, "output, mask = your_function(values, valid, context)", "code"
            ),
            text(
                44,
                111,
                "RCFP aligns the inputs and renders the result as a tile.",
                "muted",
            ),
            text(24, 163, "Example with a vegetation score", "heading"),
            text(
                24,
                190,
                "GET /singleband/vegetation-score/lagoon/value/preview.png",
                "code",
            ),
            box(24, 208, 228, 261, "panel"),
            box(286, 208, 238, 261, "panel"),
            box(558, 208, 218, 261, "panel"),
            text(44, 247, "RCFP reads", "heading"),
            text(44, 283, "Red band"),
            text(44, 310, "Near-infrared band"),
            rule(44, 329, 232, 329),
            text(44, 357, "Align both bands to the", "muted"),
            text(44, 381, "requested grid and", "muted"),
            text(44, 405, "pass validity masks.", "muted"),
            arrow(256, 337, 281, 337),
            text(306, 247, "Your function", "heading"),
            text(306, 276, "vegetation_score()", "code"),
            text(306, 310, "Compute NDVI and"),
            text(306, 336, "scale positive values."),
            rule(306, 350, 504, 350),
            text(306, 378, "Example weather input", "muted"),
            text(306, 403, "Weather factor = 0.7", "code"),
            box(306, 415, 198, 38, "accent"),
            text(405, 440, "Return scores + mask", "muted", "middle"),
            arrow(528, 337, 553, 337),
            text(578, 247, "RCFP renders", "heading"),
            box(590, 261, 154, 154, "map"),
            png(examples / "model.png", 590, 261, 154, 154),
            *legend(578, 424, 178, "Low (0)", "High (1)"),
        ],
        palette,
    )


def browser_sdk(assets):
    save_svg(
        assets / "browser-sdk.svg",
        "Put RCFP imagery in your own web app",
        "The RCFP JavaScript SDK discovers the layers on an RCFP server and builds the tile source for the layer selected in an independent Leaflet app.",
        362,
        [
            box(24, 25, 310, 82, "panel"),
            text(44, 59, "RCFP tile server", "heading"),
            text(44, 86, "Lists available layers", "muted"),
            arrow(179, 111, 179, 135),
            box(24, 144, 310, 134, "accent"),
            text(44, 179, "RCFP JavaScript SDK", "heading"),
            text(44, 206, "@rcfp/sdk", "code"),
            text(44, 234, "Get layers for the picker.", "muted"),
            text(44, 260, "Build the selected tile source.", "muted"),
            text(44, 314, "Leaflet, MapLibre, and OpenLayers", "muted"),
            arrow(340, 209, 372, 209),
            box(382, 25, 394, 312, "panel"),
            text(402, 63, "Your web app", "heading"),
            png(assets / "leaflet.png", 398, 79, 362, 241),
        ],
    )


def publication(assets, examples):
    save_svg(
        assets / "render-reuse.svg",
        "Map image delivery for returning viewers and reports",
        "A dataset URL can point to newer imagery. On a return visit, the browser can keep its saved image if the server confirms it is unchanged. A report link with a pinned revision displays the cited image while it matches and reports a mismatch if the rendering changes.",
        347,
        [
            box(24, 23, 356, 300, "panel"),
            box(420, 23, 356, 300, "panel"),
            text(44, 63, "Someone revisits a map", "heading"),
            text(44, 93, "The browser has a saved image.", "muted"),
            box(44, 116, 108, 108, "map"),
            png(examples / "published.png", 44, 116, 108, 108),
            arrow(160, 169, 189, 169),
            text(202, 157, "The browser asks", "muted"),
            text(202, 185, "“Did it change?”", "emphasis"),
            box(44, 242, 316, 61, "accent"),
            text(58, 267, "If the image is unchanged", "muted"),
            text(58, 290, "Keep it. Save a download.", "emphasis"),
            text(440, 63, "A report cites a map", "heading"),
            text(440, 93, "The link names one rendering.", "muted"),
            box(440, 116, 108, 108, "map"),
            png(examples / "published.png", 440, 116, 108, 108),
            arrow(556, 169, 581, 169),
            text(592, 157, "If it still matches", "muted"),
            text(592, 185, "Show that image", "emphasis"),
            box(440, 242, 316, 61, "warning"),
            text(454, 267, "If the dataset gets newer imagery", "muted"),
            text(454, 290, "The link reports a mismatch.", "emphasis"),
        ],
    )


def operations(assets, app):
    def counters():
        status, _, body, _, _ = app.request("GET", "/__terracotta/metrics")
        assert status == 200
        data = json.loads(body)
        return {
            "submitted": data["submitted"],
            "render_cache": {"hits": data["render_cache"]["hits"]},
        }

    assert counters() == {"submitted": 0, "render_cache": {"hits": 0}}
    readings = []
    responses = []
    for _ in range(2):
        status, _, body, _, _ = app.request("GET", "/singleband/lagoon/red/preview.png")
        assert status == 200
        responses.append(body)
        readings.append(counters())
    first, repeat = readings
    assert responses[0] == responses[1]
    assert first == {"submitted": 1, "render_cache": {"hits": 0}}
    assert repeat == {"submitted": 1, "render_cache": {"hits": 1}}

    save_svg(
        assets / "render-counters.svg",
        "GET /__terracotta/metrics after two identical preview requests",
        "Actual JSON excerpts show cumulative counters. Submitted stays at one raster job while render_cache.hits rises from zero to one on the repeat.",
        355,
        [
            box(24, 20, 752, 64, "accent"),
            text(44, 50, "GET /__terracotta/metrics", "code"),
            text(
                44,
                73,
                "JSON excerpts from two identical requests with caching enabled",
                "muted",
            ),
            box(24, 104, 356, 225, "panel"),
            box(420, 104, 356, 225, "panel"),
            text(44, 142, "After the first request", "heading"),
            text(440, 142, "After the identical repeat", "heading"),
            *json_lines(44, 171, first),
            *json_lines(440, 171, repeat),
            text(44, 307, "One raster job submitted", "emphasis"),
            text(440, 307, "Cache hit. No new raster job.", "emphasis"),
        ],
    )


def build_figures(examples, renders, assets):
    app = rcfp.NativeApplication(
        str(examples / "demo-data/map.sqlite"),
        {"EXPOSE_METRICS": True, "RENDER_CACHE_BYTES": 4194304},
    )
    palette = viridis_definition(app)
    explorer(assets, renders, palette)
    stored_expression(assets, examples)
    stac_discovery(assets, examples)
    mosaic(assets, examples)
    model(assets, examples, palette)
    browser_sdk(assets)
    publication(assets, examples)
    operations(assets, app)
