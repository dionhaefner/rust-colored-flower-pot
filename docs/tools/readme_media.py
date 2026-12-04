"""Capture the README walkthrough and feature demos from real RCFP responses."""

from __future__ import annotations

import argparse
import io
import json
import os
import runpy
import shutil
import subprocess
import sys
from contextlib import ExitStack
from math import cos, pi
from pathlib import Path
from urllib.parse import urlencode

from feature_figures import build_figures
from PIL import Image
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests"))
from browser_contracts import ports, ready
from viewer_helpers import select_layer, settled, view_link

WIDTH = 900


def save_gif(path, frames, durations):
    samples = Image.new("RGB", (160, 92 * len(frames)))
    for index, frame in enumerate(frames):
        samples.paste(frame.resize((160, 92)), (0, index * 92))
    palette = samples.quantize(colors=192)
    images = [
        frame.quantize(palette=palette, dither=Image.Dither.NONE) for frame in frames
    ]
    images[0].save(
        path,
        save_all=True,
        append_images=images[1:],
        duration=durations,
        loop=0,
        optimize=True,
        disposal=1,
    )


def walkthrough(page, viewer, assets, work):
    page.set_viewport_size({"width": 1200, "height": 690})
    page.goto(viewer)
    select_layer(page, '["lagoon","red"]')
    page.get_by_label("Search layers").fill("")
    page.get_by_label("Display mode").select_option("rgb")
    settled(page)
    render = page.evaluate(
        """() => ({
          mode: "rgb", keys: ["lagoon"],
          params: Object.fromEntries(["r", "g", "b"].flatMap(channel => [
            [channel, document.getElementById(channel).value],
            [channel + "_range", ["min", "max"].map(end =>
                Number(document.getElementById(channel + "-" + end).value))],
          ])),
        })"""
    )
    start_view = view_link(page, render, center=[12.342, 45.443], zoom=14)
    page.goto("about:blank")
    page.goto(start_view)
    expect(page.locator("#header-layer")).to_have_text("lagoon / RGB")
    expect(page.locator("#notice")).to_be_hidden()
    settled(page)
    basemap = page.get_by_label("Basemap")
    if basemap.input_value() == "context":
        basemap.select_option("land")
    page.evaluate(
        """() => {
          const cursor = document.createElement("div");
          cursor.style.cssText = "position:fixed;z-index:99999;width:14px;height:14px;"
            + "opacity:0;border-radius:50%;background:#fff9;box-shadow:0 0 0 1px #18262b;"
            + "pointer-events:none;transform:translate(-50%,-50%);";
          document.body.append(cursor);
          document.addEventListener("mousemove", ({clientX, clientY}) => {
            cursor.style.left = clientX + "px";
            cursor.style.top = clientY + "px";
            cursor.style.opacity = 1;
          });
          document.addEventListener("mousedown", () => cursor.style.background = "#f6be8e");
          document.addEventListener("mouseup", () => cursor.style.background = "#fff9");
        }"""
    )
    frames, durations = [], []

    def center(control):
        box = control.bounding_box()
        return (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)

    def cover_viewport():
        page.wait_for_function(
            """() => {
                const map = document.querySelector("#map").getBoundingClientRect();
                const tiles = document.querySelectorAll("#map .leaflet-tile-loaded");
                let covered = 0;
                for (const tile of tiles) {
                    if (!tile.naturalWidth || getComputedStyle(tile).opacity !== "1"
                        || getComputedStyle(tile.closest(".leaflet-layer")).opacity !== "1") {
                        continue;
                    }
                    const box = tile.getBoundingClientRect();
                    const width = Math.min(box.right, map.right) - Math.max(box.left, map.left);
                    const height = Math.min(box.bottom, map.bottom) - Math.max(box.top, map.top);
                    if (width > 0 && height > 0) covered += width * height;
                }
                return covered >= map.width * map.height;
            }"""
        )

    def capture(duration=60, *, show_loading=False):
        if not show_loading:
            cover_viewport()
        with Image.open(io.BytesIO(page.screenshot())) as image:
            height = round(image.height * WIDTH / image.width)
            frames.append(
                image.convert("RGB").resize((WIDTH, height), Image.Resampling.LANCZOS)
            )
        durations.append(duration)

    def glide(start, end, steps, duration=60):
        x, y = start
        dx, dy = end[0] - x, end[1] - y
        for step in range(1, steps + 1):
            progress = (1 - cos(pi * step / steps)) / 2
            page.mouse.move(x + dx * progress, y + dy * progress)
            capture(duration)

    def drag(start, end):
        page.mouse.move(*start)
        capture(140)
        page.mouse.down()
        try:
            glide(start, end, 24)
            page.wait_for_timeout(90)
        finally:
            page.mouse.up()
        capture(400)

    def zoom_twice(direction, pointer):
        button = page.get_by_role("button", name=f"Zoom {direction}", exact=True)
        target = center(button)
        glide(pointer, target, 7, 45)
        for pause in (200, 500):
            button.click()
            for _ in range(8):
                page.wait_for_timeout(20)
                capture(60, show_loading=True)
            capture(pause)
        return target

    start, far = (1180, 276), (378, 558)
    page.mouse.move(*start)
    capture(650)
    frames[-1].save(assets / "navigation.png")
    drag(start, far)
    # Spread the new tile arrivals across several frames of the zoom-out.
    network = page.context.new_cdp_session(page)
    connection = {"offline": False, "downloadThroughput": -1, "uploadThroughput": -1}
    network.send("Network.emulateNetworkConditions", {**connection, "latency": 85})
    try:
        pointer = zoom_twice("out", far)
    finally:
        network.send("Network.emulateNetworkConditions", {**connection, "latency": 0})
        network.detach()

    mode = page.get_by_label("Display mode")
    mode_pointer = center(mode)
    glide(pointer, mode_pointer, 8, 45)
    mode.select_option("compute")
    page.get_by_role("button", name="Use NDVI").click()
    capture(650)
    page.get_by_role("button", name="Apply expression").click()
    expect(page.locator("#header-layer")).to_have_text("lagoon / Expression")
    expect(page.locator("#notice")).to_be_hidden()
    page.get_by_role("tab", name="Style").click()
    page.locator("#colormap summary").click()
    capture(360)
    palette = page.get_by_role("button", name="Viridis", exact=True)
    pointer = center(palette)
    with page.expect_response(
        lambda response: (
            "/compute/" in response.url and "colormap=viridis" in response.url
        )
    ):
        palette.click()
    expect(page.locator("#notice")).to_be_hidden()
    settled(page)
    capture(570)

    layers_tab = page.get_by_role("tab", name="Layers", exact=False)
    tab_pointer = center(layers_tab)
    glide(pointer, tab_pointer, 6, 45)
    layers_tab.click()
    glide(tab_pointer, mode_pointer, 4, 45)
    mode.select_option("rgb")
    expect(page.locator("#header-layer")).to_have_text("lagoon / RGB")
    expect(page.locator("#notice")).to_be_hidden()
    capture(250)
    pointer = zoom_twice("in", mode_pointer)
    glide(pointer, far, 7, 45)
    # Compensate for pixel rounding across the zoom steps.
    drag(far, (start[0] + 3, start[1] - 3))
    frames.append(frames[0])
    durations.append(100)

    save_gif(assets / "navigation.gif", frames, durations)
    for index in range(0, len(frames), 5):
        frames[index].save(work / f"frame-{index:02}.png")


def feature_screenshots(page, service, assets, examples):
    for name in ("ndvi", "stac", "mosaic", "model"):
        shutil.copyfile(examples / f"{name}.png", assets / f"{name}.png")

    page.set_viewport_size({"width": 620, "height": 430})
    page.goto(service + "/explore/examples/leaflet.html")
    page.get_by_label("Dataset").select_option(label="lagoon / red")
    settled(page)
    page.wait_for_function(
        """() => [...document.querySelectorAll('.leaflet-tile')].every(tile =>
            tile.classList.contains('leaflet-tile-loaded') && getComputedStyle(tile).opacity === '1')"""
    )
    page.screenshot(path=assets / "leaflet.png", full_page=True)

    publication = service + "/published.html"
    page.route(
        publication + "*",
        lambda route: route.fulfill(path=ROOT / "docs/examples/rendered-cache.html"),
    )
    page.set_viewport_size({"width": 880, "height": 440})
    page.goto(
        publication
        + "?"
        + urlencode({"url": service + "/singleband/lagoon/red/preview.png"})
    )
    page.get_by_role("button", name="Load snapshot").click()
    expect(page.get_by_role("status")).to_contain_text("?revision=")
    page.wait_for_function("document.querySelector('#image').naturalWidth > 0")
    page.screenshot(path=assets / "publication.png")

    page.goto(service + "/__terracotta/metrics")
    panel = page.locator("pre")
    panel.evaluate(
        """pre => {
          const {workers, queued, queue_capacity, render_cache} = JSON.parse(pre.textContent);
          pre.textContent = JSON.stringify(
            {workers, queued, queue_capacity, render_cache},
            null, 2
          );
          pre.style.cssText = "font-size:15px;line-height:1.55;margin:24px";
        }"""
    )
    page.screenshot(path=assets / "operations.png")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--binary", type=Path, required=True, help="Native bundle executable"
    )
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument(
        "--features",
        type=Path,
        required=True,
        help="Feature figure and screenshot directory",
    )
    parser.add_argument(
        "--sources", type=Path, help="Use previously downloaded demo rasters"
    )
    args = parser.parse_args()
    binary = args.binary.resolve()
    work = args.work.resolve()
    work.mkdir(parents=True, exist_ok=False)
    args.assets.mkdir(parents=True, exist_ok=True)
    args.features.mkdir(parents=True, exist_ok=True)
    prepare = runpy.run_path(str(ROOT / "packaging/demo/prepare.py"))["prepare"]
    manifest = prepare(binary, work / "public-demo", sources=args.sources)
    examples = work / "features"
    subprocess.run(
        [sys.executable, str(ROOT / "tests/native_demos.py"), "--out", str(examples)],
        check=True,
    )
    renders = work / "renders"
    subprocess.run(
        [
            sys.executable,
            str(ROOT / "docs/examples/render_images.py"),
            str(examples / "demo-data/map.sqlite"),
            str(renders),
        ],
        check=True,
    )

    services = [f"http://127.0.0.1:{port}" for port in ports()]
    catalogs = [
        work / "public-demo/catalog.sqlite",
        examples / "demo-data/map.sqlite",
    ]
    responses, errors, external = [], [], []
    with ExitStack() as cleanup, (work / "services.log").open("w") as log:
        for service, catalog, queue in zip(
            services, catalogs, ("64", "8"), strict=True
        ):
            backend = subprocess.Popen(
                [
                    binary,
                    "serve",
                    "-d",
                    catalog,
                    "--bind",
                    service.removeprefix("http://"),
                ],
                env={
                    **os.environ,
                    "TC_RASTER_WORKERS": "2",
                    "TC_RASTER_QUEUE_CAPACITY": queue,
                    "TC_RENDER_CACHE_BYTES": "4194304",
                    "TC_EXPOSE_METRICS": "true",
                },
                stdout=log,
                stderr=log,
            )
            cleanup.callback(backend.wait, timeout=10)
            cleanup.callback(backend.terminate)
            ready(service + "/keys", backend)

        viewer = subprocess.check_output(
            [binary, "connect", services[0], "--local", "--no-browser"],
            text=True,
        ).strip()
        assert viewer == services[0] + "/explore/"
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True, args=["--no-sandbox"])
            context = browser.new_context()

            def local_only(route):
                if route.request.url.startswith(tuple(s + "/" for s in services)):
                    route.continue_()
                else:
                    external.append(route.request.url)
                    route.abort()

            context.route("**/*", local_only)
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on(
                "response",
                lambda response: responses.append((response.url, response.status)),
            )
            walkthrough(page, viewer, args.assets, work)
            feature_screenshots(page, services[1], args.features, examples)
            browser.close()
    build_figures(examples, renders, args.features)

    assert not errors, errors
    assert not external, external
    assert all(status < 400 for _, status in responses), responses
    assert any("/rgb/" in url for url, _ in responses)
    assert any("/compute/" in url for url, _ in responses)
    (work / "report.json").write_text(
        json.dumps({"sources": manifest, "responses": len(responses)}, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
