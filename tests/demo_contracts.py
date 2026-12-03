"""Check the demo catalog, Lambda adapter, CORS and Pages viewer in Chromium."""

from __future__ import annotations

import argparse
import base64
import functools
import hashlib
import importlib.util
import io
import json
import os
import queue
import re
import socket
import sqlite3
import subprocess
import threading
import time
import urllib.request
from http.server import (
    BaseHTTPRequestHandler,
    SimpleHTTPRequestHandler,
    ThreadingHTTPServer,
)
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from PIL import Image, ImageColor
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def helper(name):
    path = ROOT / "packaging/demo" / f"{name}.py"
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def server(handler):
    service = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=service.serve_forever, daemon=True).start()
    return service


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--binary", type=Path)
    mode.add_argument("--image")
    parser.add_argument("--remote-catalog", action="store_true")
    parser.add_argument(
        "--sources", type=Path, help="Use previously downloaded rasters"
    )
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    process = None
    services = []
    invoke_lock = threading.Lock()
    checks = []
    log = (out / "runtime.log").open("w")
    try:
        if args.binary:
            binary = args.binary.resolve()
            prepared = out / "prepared"
            manifest = helper("prepare").prepare(binary, prepared, sources=args.sources)
            database = prepared / "catalog.sqlite"
            events, replies = queue.Queue(), queue.Queue()

            class Runtime(BaseHTTPRequestHandler):
                def log_message(self, *_):
                    pass

                def do_GET(self):
                    event = events.get()
                    data = json.dumps(event).encode()
                    self.send_response(200)
                    self.send_header(
                        "Lambda-Runtime-Aws-Request-Id", "demo-test-request"
                    )
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)

                def do_POST(self):
                    value = json.loads(
                        self.rfile.read(int(self.headers["Content-Length"]))
                    )
                    replies.put(value)
                    self.send_response(202)
                    self.end_headers()

            runtime = server(Runtime)
            services.append(runtime)

            def invoke(event):
                with invoke_lock:
                    events.put(event)
                    return replies.get(timeout=30)

        else:
            container = subprocess.check_output(
                ["docker", "create", args.image], text=True
            ).strip()
            try:
                for name in ("catalog.sqlite", "manifest.json"):
                    subprocess.run(
                        [
                            "docker",
                            "cp",
                            f"{container}:/var/task/{name}",
                            str(out / name),
                        ],
                        check=True,
                    )
            finally:
                subprocess.run(["docker", "rm", container], check=True)
            database = out / "catalog.sqlite"
            manifest = json.loads((out / "manifest.json").read_text())
            assert (
                hashlib.sha256(database.read_bytes()).hexdigest()
                == manifest["catalog_sha256"]
            )
            with sqlite3.connect(database) as connection:
                paths = [
                    row[0] for row in connection.execute("SELECT path FROM datasets")
                ]
                assert all(
                    path.startswith(
                        "s3://" if args.remote_catalog else "/var/task/data/"
                    )
                    for path in paths
                )
                for row in manifest["fixtures"]:
                    connection.execute(
                        "UPDATE datasets SET path = ? WHERE scene = ? AND band = ?",
                        (f"/var/task/data/{row['file']}", row["scene"], row["band"]),
                    )
            with socket.socket() as listener:
                listener.bind(("127.0.0.1", 0))
                port = listener.getsockname()[1]

            def invoke(event):
                with invoke_lock:
                    request = urllib.request.Request(
                        f"http://127.0.0.1:{port}/2015-03-31/functions/function/invocations",
                        data=json.dumps(event).encode(),
                        headers={"Content-Type": "application/json"},
                    )
                    with urllib.request.urlopen(request, timeout=30) as response:
                        return json.load(response)

        with sqlite3.connect(database) as connection:
            assert (
                connection.execute("SELECT COUNT(*) FROM metadata").fetchone()[0] == 6
            )
        assert {(row["scene"], row["band"]) for row in manifest["fixtures"]} == {
            ("lagoon", "red"),
            ("lagoon", "green"),
            ("lagoon", "blue"),
            ("lagoon", "nir"),
            ("dolomites", "elevation"),
            ("cape-town", "elevation"),
        }
        checks.append("pinned-assets-and-precomputed-catalog")

        class Api(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def dispatch(self):
                url = urlsplit(self.path)
                body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                response = invoke(
                    {
                        "version": "2.0",
                        "rawPath": url.path,
                        "rawQueryString": url.query,
                        "requestContext": {"http": {"method": self.command}},
                        "headers": dict(self.headers),
                        "body": base64.b64encode(body).decode(),
                        "isBase64Encoded": True,
                    }
                )
                data = (
                    base64.b64decode(response["body"])
                    if response["isBase64Encoded"]
                    else response["body"].encode()
                )
                self.send_response(response["statusCode"])
                for key, value in response["headers"].items():
                    if key.lower() != "content-length":
                        self.send_header(key, value)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = do_OPTIONS = dispatch

        api = server(Api)
        services.append(api)
        site_root = out / "site"
        site_root.mkdir()
        static = server(
            functools.partial(SimpleHTTPRequestHandler, directory=str(site_root))
        )
        services.append(static)
        origin = f"http://127.0.0.1:{static.server_port}"
        allowed = json.dumps([origin.replace(".", "\\.") + "$"])
        env = {
            **os.environ,
            "TC_DRIVER_PATH": str(database),
            "TC_COMPAT_PROFILE": "native",
            "TC_ALLOWED_ORIGINS_METADATA": allowed,
            "TC_ALLOWED_ORIGINS_TILES": allowed,
            "TC_RASTER_WORKERS": "1",
            "TC_RASTER_QUEUE_CAPACITY": "4",
        }
        if args.binary:
            env["AWS_LAMBDA_RUNTIME_API"] = f"127.0.0.1:{runtime.server_port}"
            env["TERRACOTTA_RUNTIME_ROOT"] = str(binary.parent.parent)
            process = subprocess.Popen(
                [str(binary), "lambda-runtime"], env=env, stdout=log, stderr=log
            )
        else:
            process = subprocess.Popen(
                [
                    "docker",
                    "run",
                    "--rm",
                    "--name",
                    f"rcfp-demo-test-{os.getpid()}",
                    "--platform",
                    "linux/amd64",
                    "--read-only",
                    "--tmpfs",
                    "/tmp:rw,size=512m",
                    "-p",
                    f"127.0.0.1:{port}:8080",
                    "-v",
                    f"{database}:/var/task/catalog.sqlite:ro",
                    "-e",
                    f"TC_ALLOWED_ORIGINS_METADATA={allowed}",
                    "-e",
                    f"TC_ALLOWED_ORIGINS_TILES={allowed}",
                    args.image,
                ],
                stdout=log,
                stderr=log,
            )
            for _ in range(60):
                if process.poll() is not None:
                    raise RuntimeError("Lambda image exited; inspect runtime.log")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=1):
                        break
                except OSError:
                    time.sleep(0.5)
            else:
                raise RuntimeError("Lambda runtime emulator did not listen")

        def event(path, method="GET", headers=None):
            url = urlsplit(path)
            return invoke(
                {
                    "version": "2.0",
                    "rawPath": url.path,
                    "rawQueryString": url.query,
                    "requestContext": {"http": {"method": method}},
                    "headers": headers or {"Origin": origin},
                }
            )

        assert (
            json.loads(event("/__terracotta/identity")["body"])["compatibility_profile"]
            == "native"
        )
        assert len(json.loads(event("/datasets")["body"])["datasets"]) == 6
        preview = "/singleband/lagoon/red/preview.png?stretch_range=%5B0%2C3000%5D"
        for path in (
            preview,
            "/singleband/dolomites/elevation/preview.png",
            "/singleband/cape-town/elevation/preview.png",
        ):
            image_response = event(path)
            assert (
                image_response["statusCode"] == 200
                and image_response["isBase64Encoded"]
            )
            png = base64.b64decode(image_response["body"])
            with Image.open(io.BytesIO(png)) as image:
                assert image.convert("RGBA").getchannel("A").getextrema()[1] > 0
                low, high = image.convert("L").getextrema()
                assert low < high
            (out / (path.split("/")[2] + ".png")).write_bytes(png)
        response = event(preview)
        assert response["headers"]["access-control-allow-origin"] == origin
        assert (
            "access-control-allow-origin"
            not in event(preview, headers={"Origin": origin + ".invalid"})["headers"]
        )
        assert (
            event(
                "/keys",
                "OPTIONS",
                {"Origin": origin, "Access-Control-Request-Method": "GET"},
            )["statusCode"]
            == 200
        )
        assert event("/singleband/missing/red/preview.png")["statusCode"] == 404
        checks.append("persistent-runtime-decodes-all-scenes-and-enforces-cors")

        demo = site_root / "project/demo"
        endpoint = f"http://127.0.0.1:{api.server_port}"
        export = helper("export-viewer").export
        export(demo, endpoint, "demo-fixtures")
        explore = site_root / "project/explore"
        export(explore)
        standalone_html = (explore / "index.html").read_text()
        assert 'id="demo-about"' not in standalone_html
        assert 'id="demo-header-info"' not in standalone_html
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                headless=True, args=["--no-sandbox", "--enable-unsafe-swiftshader"]
            )
            try:
                page = browser.new_page(viewport={"width": 1280, "height": 900})
                page.add_init_script("""\
                    document.addEventListener('readystatechange', () => {
                        if (document.readyState !== 'interactive' || !window.L) return;
                        L.Map.addInitHook(function () {
                            if (this.getContainer().id === 'map') window.explorerMap = this;
                        });
                    });
                    """)
                map_view = "[explorerMap.getCenter(), explorerMap.getZoom()]"
                positron = "https://tiles.openfreemap.org/styles/positron"
                page.route(
                    positron,
                    lambda route: route.fulfill(
                        json={
                            "version": 8,
                            "sources": {},
                            "layers": [
                                {
                                    "id": "background",
                                    "type": "background",
                                    "paint": {"background-color": "#edeff0"},
                                }
                            ],
                        }
                    ),
                )
                page.route(
                    "https://tile.openstreetmap.org/**",
                    lambda route: route.fulfill(
                        path=ROOT / "tests/fixtures/demo/preview.png",
                        content_type="image/png",
                    ),
                )
                errors, responses = [], []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on(
                    "response",
                    lambda response: responses.append((response.url, response.status)),
                )
                page.goto(origin + "/project/demo/", wait_until="networkidle")
                header = page.get_by_role("banner")
                brand = header.get_by_role("link", name="RCFP demo documentation")
                expect(brand).to_have_text("RCFP demo")
                expect(brand).to_have_attribute(
                    "href", "../how-to/demo.html#try-the-live-demo"
                )
                info_button = header.get_by_label("About the RCFP demo")
                title = brand.bounding_box()
                icon = info_button.locator("svg").bounding_box()
                title_center = title["y"] + title["height"] / 2
                icon_center = icon["y"] + icon["height"] / 2
                assert abs(title_center - icon_center) <= 0.5
                github = header.get_by_role("link", name="RCFP on GitHub")
                expect(github).to_be_hidden()
                info_button.hover()
                expect(github).to_be_visible()
                github.hover()
                expect(github).to_be_visible()
                brand.hover()
                expect(github).to_be_hidden()
                brand.focus()
                brand.press("Tab")
                expect(info_button).to_be_focused()
                expect(github).to_be_visible()
                page.keyboard.press("Escape")
                expect(github).to_be_hidden()
                guide = origin + "/project/how-to/demo.html"
                page.route(guide, lambda route: route.fulfill(status=204))
                with page.expect_response(guide):
                    brand.click()
                checks.append("demo-header-guide-link-and-hover-and-keyboard-info")
                page.get_by_role("tab", name="Details").click()
                demo_info = page.locator("#demo-about")
                demo_info.get_by_text("About this demo", exact=True).click()
                source_link = demo_info.get_by_role("link", name="Source on GitHub")
                expect(source_link).to_be_visible()
                expect(source_link).to_have_attribute(
                    "href", "https://github.com/dionhaefner/rust-colored-flower-pot"
                )
                expect(demo_info.get_by_text("x86_64", exact=False)).to_be_visible()
                page.get_by_role("tab", name="Layers", exact=False).click()
                checks.append("demo-cloud-and-source-links-in-details")
                expect(page.locator(".leaflet-control-attribution")).to_contain_text(
                    "Contains modified Copernicus Sentinel data 2021"
                )
                expect(page.locator(".layer-row")).to_have_count(4)
                expect(page.locator(".leaflet-tile-loaded").first).to_be_visible()
                expect(page.locator("#mode")).to_have_value("rgb")
                expect(page.get_by_label("Observation key")).to_be_hidden()
                layer_images = page.locator(".layer-row img")
                expect(layer_images).to_have_count(4)
                for image in layer_images.all():
                    expect(image).to_have_js_property("naturalWidth", 96)
                scene = page.locator("#demo-scene summary")
                scene.press("Enter")
                choices = page.get_by_role("group", name="Scene", exact=True)
                expect(choices.get_by_role("button")).to_have_count(3)
                scene_images = choices.locator("img")
                expect(scene_images).to_have_count(3)
                for image in scene_images.all():
                    expect(image).to_have_js_property("naturalWidth", 96)
                scene.press("ArrowDown")
                expect(
                    choices.get_by_role("button", name="Venice lagoon")
                ).to_be_focused()
                page.keyboard.press("Escape")
                expect(scene).to_be_focused()
                expect(choices).to_be_hidden()
                page.get_by_role("tab", name="Style").click()
                for channel in ("Red", "Green", "Blue"):
                    expect(
                        page.get_by_label(f"{channel} contrast minimum")
                    ).to_be_visible()
                transform = "gamma r 1.2 saturation 1.25"
                correction = page.get_by_label("Color transform", exact=True)
                correction.fill(transform)
                with page.expect_response(
                    lambda response: (
                        "/rgb/lagoon/" in response.url
                        and parse_qs(urlsplit(response.url).query).get(
                            "color_transform"
                        )
                        == [transform]
                        and response.status == 200
                    )
                ):
                    correction.press("Tab")
                expect(page.locator("#workspace")).to_have_attribute(
                    "aria-busy", "false"
                )
                for element in page.locator("#rgb-contrast input[type=number]").all():
                    value = element.input_value()
                    assert value == format(float(value), ".5g"), value
                page.get_by_role("tab", name="Layers", exact=False).click()
                initial_center, initial_zoom = page.evaluate(map_view)
                page.evaluate("""\
                    explorerMap.setZoom(explorerMap.getZoom() + 1, {animate: false});
                    explorerMap.panBy([120, 60], {animate: false});
                    """)
                center, zoom = page.evaluate(map_view)
                assert center != initial_center and zoom > initial_zoom
                held_tiles = []
                singleband_tiles = re.compile(
                    r"/singleband/lagoon/red/\d+/\d+/\d+\.png\?"
                )
                page.route(singleband_tiles, lambda route: held_tiles.append(route))
                mode = page.get_by_label("Display mode", exact=True)
                page.get_by_role("button", name="lagoon / red", exact=True).click()
                expect(mode).to_have_value("singleband")
                raster_layers = page.locator(".leaflet-tile-pane > .leaflet-layer")
                expect(raster_layers).to_have_count(2)
                expect(raster_layers.first).to_have_css("opacity", "1")
                expect(raster_layers.last).to_have_css("opacity", "0")
                page.unroute(singleband_tiles)
                for route in held_tiles:
                    route.continue_()
                expect(raster_layers).to_have_count(1)
                expect(raster_layers.first).to_have_css("opacity", "1")
                assert page.evaluate(map_view) == [center, zoom]

                zoom_requests = []
                page.route(singleband_tiles, lambda route: zoom_requests.append(route))
                with page.expect_request(singleband_tiles):
                    page.get_by_role("button", name="Zoom in").click()
                expect(
                    raster_layers.locator(".leaflet-tile-loaded").first
                ).to_be_visible()
                page.unroute(singleband_tiles)
                for route in zoom_requests:
                    route.continue_()
                checks.append("decoded-tiles-remain-visible-during-zoom")

                refresh = page.get_by_role("button", name="Refresh")
                refresh.click()
                expect(refresh).to_be_enabled()
                expect(mode).to_have_value("singleband")
                expect(page.locator("#workspace")).to_have_attribute(
                    "aria-busy", "false"
                )
                checks.append(
                    "mode-switch-keeps-one-visible-layer-and-refresh-preserves-mode"
                )
                view = page.evaluate(map_view)
                green = page.get_by_role("button", name="lagoon / green", exact=True)
                green.click()
                expect(green).to_have_attribute("aria-pressed", "true")
                assert page.evaluate(map_view) == view
                checks.append("demo-band-switches-preserve-map-center-and-zoom")

                page.get_by_role("tab", name="Style").click()
                page.locator("#colormap summary").click()
                palette = page.get_by_role("group", name="Color palette")
                spec = json.loads((ROOT / "src/assets/swagger.json").read_text())
                declared = next(
                    parameter["schema"]["enum"]
                    for parameter in spec["paths"]["/colormap"]["get"]["parameters"]
                    if parameter["name"] == "colormap"
                )
                names = palette.get_by_role("button").evaluate_all(
                    "rows => rows.map(row => row.dataset.value)"
                )
                common = [
                    "",
                    "viridis",
                    "cividis",
                    "plasma",
                    "inferno",
                    "magma",
                    "terrain",
                    "rdbu",
                ]
                assert names == common + [
                    name for name in declared if name and name not in common
                ]
                expect(palette.get_by_role("heading")).to_have_text(
                    ["Common palettes", "More palettes"]
                )
                assert palette.locator(".palette-ramp").evaluate_all(
                    "ramps => ramps.every(ramp => getComputedStyle(ramp).backgroundImage.startsWith('linear-gradient'))"
                )
                with page.expect_response(
                    lambda response: (
                        "/colormap?" in response.url
                        and "colormap=viridis_r" in response.url
                        and response.status == 200
                    )
                ):
                    palette.get_by_role(
                        "button", name="Viridis (reversed)", exact=True
                    ).click()
                expect(palette).to_be_hidden()

                page.get_by_role("tab", name="Layers", exact=False).click()
                mode.select_option("compute")
                page.get_by_label("Expression format").click()
                expect(page.locator("#expression-format")).to_be_visible()
                page.get_by_label("Expression format").click()
                page.get_by_text("More bands", exact=True).click()
                for name, band in (("v3", "green"), ("v4", "blue"), ("v5", "nir")):
                    page.get_by_label(f"Band {name}").select_option(band)
                page.get_by_label("Expression", exact=True).fill(
                    "(1.0*v1 + v2 + v3 + v4 + v5) / 25000"
                )
                with page.expect_response(
                    lambda response: (
                        "/compute/lagoon/" in response.url
                        and "v5=nir" in response.url
                        and response.status == 200
                    )
                ):
                    page.get_by_role("button", name="Apply expression").click()
                expect(page.locator("#workspace")).to_have_attribute(
                    "aria-busy", "false"
                )
                refresh.click()
                expect(refresh).to_be_enabled()
                expect(mode).to_have_value("compute")
                expect(page.get_by_label("Band v5")).to_have_value("nir")
                checks.append("catalog-and-palette-previews-and-five-band-expressions")

                scene_tiles = re.compile(
                    r"/singleband/dolomites/elevation/\d+/\d+/\d+\.png\?"
                )
                held_scene_tiles = []
                scene_metadata = endpoint + "/metadata/dolomites/elevation"
                held_metadata = []
                page.route(scene_metadata, lambda route: held_metadata.append(route))
                page.route(scene_tiles, lambda route: held_scene_tiles.append(route))
                scene.click()
                prior_view = page.evaluate(map_view)
                with page.expect_request(scene_metadata):
                    choices.get_by_role("button", name="Dolomites").click()
                expect(raster_layers).to_have_count(0)
                page.unroute(scene_metadata)
                with page.expect_request(scene_tiles):
                    for route in held_metadata:
                        route.continue_()
                expect(raster_layers).to_have_count(1)
                expect(raster_layers.first).to_have_css("opacity", "0")
                page.unroute(scene_tiles)
                for route in held_scene_tiles:
                    route.continue_()
                page.wait_for_function(
                    "document.querySelector('#workspace').getAttribute('aria-busy') === 'false'"
                )
                expect(page.locator("#mode")).to_have_value("singleband")
                expect(page.locator("#scene-value")).to_have_text("Dolomites")
                assert page.evaluate(map_view)[0] != prior_view[0]
                expect(page.get_by_label("Observation key")).to_be_hidden()
                expect(page.locator(".leaflet-control-attribution")).to_contain_text(
                    "Copernicus WorldDEM-30"
                )
                expect(page.locator(".leaflet-tile-loaded").first).to_be_visible()
                expect(page.locator("#share")).to_be_hidden()
                expect(page.get_by_label("Basemap")).to_have_value("context")
                expect(page.locator(".leaflet-context-pane canvas")).to_be_visible()
                expect(page.locator(".leaflet-control-attribution")).to_contain_text(
                    "OpenFreeMap"
                )
                expect(page.get_by_label("Layer opacity")).to_have_value("100")
                checks.append(
                    "scene-switch-removes-old-raster-before-metadata-or-tiles"
                )
                page.get_by_label("Basemap").select_option("land")
                page.locator("#opacity").evaluate(
                    "slider => { slider.value = 0; slider.dispatchEvent(new Event('input')); }"
                )
                land = page.locator(".leaflet-land-pane path").first
                expect(land).to_be_visible()
                fill = ImageColor.getrgb(land.get_attribute("fill"))
                with Image.open(io.BytesIO(page.locator("#map").screenshot())) as image:
                    colors = image.convert("RGB").getcolors(image.width * image.height)
                assert any(count > 1000 and color == fill for count, color in colors)
                checks.append("world-land-basemap-paints-map")
                page.unroute(positron)
                page.route(positron, lambda route: route.abort())
                page.reload(wait_until="networkidle")
                expect(page.get_by_label("Basemap")).to_have_value("land")
                expect(page.locator(".leaflet-land-pane path").first).to_be_visible()
                checks.append("positron-default-and-offline-fallback")
                page.goto(
                    origin + "/project/demo/examples/leaflet.html",
                    wait_until="networkidle",
                )
                assert not errors, errors
                assert not [row for row in responses if row[1] >= 400], responses
                page.screenshot(path=str(out / "viewer.png"))
            finally:
                browser.close()
        checks.append("pages-project-path-viewer-rgb-basemap-sdk-example")
        (out / "report.json").write_text(
            json.dumps(
                {
                    "passed": True,
                    "checks": checks,
                    "runtime": "official-image-emulator"
                    if args.image
                    else "native-runtime-api-adapter",
                    "aws_service_invocation": False,
                },
                indent=2,
            )
            + "\n"
        )
    finally:
        if args.image and process:
            subprocess.run(
                ["docker", "stop", f"rcfp-demo-test-{os.getpid()}"], check=False
            )
        if process:
            process.terminate()
            process.wait(timeout=15)
        for service in reversed(services):
            service.shutdown()
            service.server_close()
        log.close()


if __name__ == "__main__":
    main()
