"""Export the bundled viewer beneath a GitHub Pages project path."""

from __future__ import annotations

import argparse
import html
import re
import shutil
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
DEMO_HEADER_INFO = """<details id="demo-header-info">
          <summary class="icon-button" aria-label="About the RCFP demo">
            <svg aria-hidden="true"><use href="#i-info" /></svg>
          </summary>
          <div class="demo-header-card">
            <p>Browse satellite and elevation imagery served by Rust-colored
              flower pot. GitHub Pages hosts the viewer, and AWS Lambda renders
              tiles from Cloud Optimized GeoTIFFs in S3.</p>
            <a href="https://github.com/dionhaefner/rust-colored-flower-pot">RCFP on GitHub</a>
          </div>
        </details>"""


def demo_info(api_url: str) -> str:
    url = urlsplit(api_url)
    if (
        url.scheme not in ("https", "http")
        or not url.hostname
        or (url.scheme == "http" and url.hostname != "127.0.0.1")
        or url.username
        or url.password
        or url.query
        or url.fragment
    ):
        raise ValueError(
            "Endpoint URL must be HTTPS without credentials, query or fragment"
        )
    region = re.search(r"\.lambda-url\.([a-z0-9-]+)\.on\.aws$", url.hostname)
    location = f" in <code>{region[1]}</code>" if region else ""
    return f"""<details id="demo-about">
              <summary>About this demo</summary>
              <p>GitHub Pages hosts the viewer. An on-demand AWS Lambda{location}
                renders tiles from private S3 Cloud Optimized GeoTIFFs using a
                packaged SQLite catalog.</p>
              <p>Each tile execution environment has 2 GiB of memory on x86_64
                and one raster worker. The default limit is eight concurrent
                invocations.</p>
              <a href="https://github.com/dionhaefner/rust-colored-flower-pot">Source on GitHub ↗</a>
              <a href="../how-to/demo.html#costs-and-operation">Deployment and costs ↗</a>
            </details>"""


def export(
    out: Path,
    api_url: str | None = None,
    revision: str = "unversioned",
) -> None:
    out.mkdir(parents=True, exist_ok=True)
    if api_url == "":
        (out / "index.html").write_text(
            '<!doctype html><html lang="en"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            "<title>RCFP demo</title><h1>RCFP demo</h1>"
            "<p>The live demo is not configured yet.</p>"
            '<p><a href="../how-to/demo.html">Deployment instructions</a></p></html>\n'
        )
        return
    info = demo_info(api_url) if api_url else ""
    client = ROOT / "src/assets/client"
    for folder in ("vendor", "examples"):
        shutil.copytree(client / folder, out / folder, dirs_exist_ok=True)
    shutil.copytree(ROOT / "js/sdk", out / "sdk", dirs_exist_ok=True)
    shutil.copy2(
        ROOT / "packaging/licenses/CLIENT-LICENSE.txt", out / "CLIENT-LICENSE.txt"
    )
    for name in (
        "viewer.js",
        "viewer.css",
        "viewer-connection.js",
        "natural-earth-land.geojson",
        "palette-previews.json",
    ):
        shutil.copy2(client / name, out / name)
    if api_url:
        shutil.copy2(Path(__file__).with_name("scenes.json"), out / "scenes.json")
    shutil.copy2(client / "templates/index.html", out / "index.html")
    shutil.copy2(client.parent / "swagger.json", out / "swagger.json")
    for path in [out / "index.html", *out.glob("examples/*.html")]:
        text = (
            path.read_text()
            .replace(
                "{{ hostname }}", html.escape((api_url or "").rstrip("/"), quote=True)
            )
            .replace("{{ profile }}", "native" if api_url else "")
            .replace("{{ source_revision }}", html.escape(revision, quote=True))
        )
        if api_url and path.name == "index.html":
            text = (
                text.replace('data-demo=""', 'data-demo="true"')
                .replace("<title>RCFP explorer</title>", "<title>RCFP demo</title>")
                .replace(
                    'href="#" aria-label="RCFP explorer home"',
                    'href="../how-to/demo.html#try-the-live-demo" aria-label="RCFP demo documentation"',
                )
                .replace(
                    'class="brand-name">RCFP</strong>',
                    'class="brand-name">RCFP demo</strong>',
                )
                .replace("<!-- demo header info -->", DEMO_HEADER_INFO)
                .replace("<!-- demo details -->", info)
            )
        path.write_text(text)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--api-url")
    parser.add_argument("--revision", default="unversioned")
    args = parser.parse_args()
    export(args.out, args.api_url, args.revision)
