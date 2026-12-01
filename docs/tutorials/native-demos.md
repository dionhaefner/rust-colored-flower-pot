# Feature demos

These are workflows RCFP adds beyond Terracotta 0.10.1. The examples use
RCFP’s native profile and build on familiar catalog keys and tile URLs. The
built-in explorer uses the existing RGB and compute routes.
[Terracotta compatibility](../compatibility.md)

<details>
<summary>Set up the local demos</summary>

[Install RCFP](../how-to/install.md) and run the following from a writable
directory. Run each demo from that same directory. Use fresh database paths
when repeating a demo, and stop the current server before starting another on
port 5000.

```sh
rcfp demo -o demo-data
```

The sample includes modified Copernicus Sentinel data 2021.

</details>

<a id="rgb-and-raster-expressions"></a>

## Build and share a map in the explorer

RCFP’s built-in explorer lets you assemble RGB composites and apply raster
expressions from the browser. You can try different renderings on the same
extent and send someone a link to the view you chose.

![Natural color and NDVI for the same Sentinel-2 extent, with the band combinations and the NDVI color scale.](../_static/native-demos/explorer-rendering.svg)

**Quick start.** Serve your catalog and connect to the bundled explorer.
Choose **RGB composite** or **Expression** under **Display mode**.

```sh
rcfp serve --source demo-data/map.sqlite
# In another terminal
rcfp connect localhost:5000 --local
```

[Rendering guide](imagery.md)

<details>
<summary>Worked demo with the Venice lagoon</summary>

Open the [live explorer](https://dionhaefner.github.io/rust-colored-flower-pot/demo/),
or serve the offline sample and connect from a second terminal.

```sh
rcfp serve --source demo-data/map.sqlite
rcfp connect localhost:5000 --local
```

Select **lagoon / red** and choose **RGB composite**. Keep the map extent fixed,
switch to **Expression**, then click **Use NDVI** and **Apply expression**.
Under **Style**, choose **Viridis**. To try sharing, use **Share view** in the
live explorer and reopen the link in another tab to restore the map extent and
expression. Sharing requires an HTTPS explorer and a server reachable by the
recipient. The loopback explorer hides **Share view**.

</details>

<a id="logical-bands-and-expressions"></a>

## Save an expression as a catalog layer

Store a formula and its display defaults under a dataset key. Any client can
then discover the calculated layer and request it through the usual
[`/singleband` route](../reference/http.md#dataset-selection-and-images), with
the same formula and palette.

![Red and near-infrared keys and a saved NDVI formula on the left. On the right, the resulting NDVI layer has its own catalog key and a rendered preview.](../_static/native-demos/stored-expression.svg)

**Quick start.** Ingest separate TIFFs into a native SQLite catalog. For a
multiband TIFF, use `--bands` to assign names to the band indexes. Register a
computed key with [`DataStore.define()`](../reference/layers.md#derived-datasets),
then start the server and look for the new key in
[`/datasets`](../reference/http.md#dataset-selection-and-images).

```sh
rcfp ingest '/data/{scene}_{band}.tif' -o imagery.sqlite --format native
rcfp serve --source imagery.sqlite
```

[Band mappings and expression syntax](../reference/layers.md)

<details>
<summary>Worked demo with a stored NDVI layer</summary>

Use [`DataStore`](../reference/layers.md#ingest-existing-imagery) to bind red
and near-infrared GeoTIFFs with
[`DataStore.create()`](../reference/layers.md#ingest-existing-imagery) and
[`DataStore.insert()`](../reference/layers.md#ingest-existing-imagery). Then save an NDVI
expression and display defaults in the native keyed SQLite catalog.

```python
from pathlib import Path
import rcfp

store = rcfp.DataStore("vegetation.sqlite")
store.create(["scene", "band"], format="native")
for band in ("red", "nir"):
    store.insert(["lagoon", band], f"demo-data/data/{band}.tif", values="scaled")
store.define(["lagoon", "ndvi"], "(nir-red)/(nir+red)",
             {"nir": ["lagoon", "nir"], "red": ["lagoon", "red"]},
             stretch=[-1, 1], colormap="viridis")
Path("ndvi.png").write_bytes(rcfp.render_preview("vegetation.sqlite", ["lagoon", "ndvi"]))
```

[`render_preview()`](../reference/python.md#results-and-ownership) returns the
PNG stored as `ndvi.png`. Run `rcfp serve -d vegetation.sqlite` and, in another
terminal, `rcfp connect localhost:5000 --local`. Choose **lagoon / ndvi** in
**Single band** mode. [Sample render](../_static/native-demos/ndvi.png)

</details>

<a id="stac-sources"></a>

## Serve tiles directly from STAC

Serve an existing imagery collection straight from STAC Item or Catalog
JSON, or from a STAC API search. RCFP turns the collection, acquisition time,
item ID, and asset name into catalog keys your usual tile clients can use.

![STAC Item JSON with the red asset nested under assets. RCFP uses the collection, datetime, item ID, and asset key to identify the singleband preview.](../_static/native-demos/stac-discovery.svg)

**Quick start.** Pass a STAC JSON document to `--source`. Inspect
[`/keys`](../reference/http.md#dataset-selection-and-images) and
[`/datasets`](../reference/http.md#dataset-selection-and-images), then pass the
discovered keys to [`/singleband`](../reference/http.md#stac-sources) or
[`/rgb`](../reference/http.md#stac-sources). Direct serving verifies and stages
the full TIFF on first use.

```sh
rcfp serve --source /path/to/catalog.json
```

[STAC searches and asset requirements](../how-to/stac.md)

<details>
<summary>Worked demo with a single STAC Item</summary>

Open a checksum-pinned local STAC Item with
[`NativeApplication`](../reference/python.md#results-and-ownership). Use
[`NativeApplication.request()`](../reference/python.md#results-and-ownership)
to discover its dataset keys and render a singleband preview.

```python
from pathlib import Path
import json
import rcfp

app = rcfp.NativeApplication("demo-data/data/lagoon-stac.json")
status, _, body, _, _ = app.request("GET", "/datasets")
assert status == 200
print(json.loads(body))
status, _, image, _, _ = app.request(
    "GET", "/singleband/sentinel/2021-06-29T10:00:00Z/lagoon/red/preview.png")
assert status == 200
Path("stac.png").write_bytes(image)
del app
```

The script lists the dataset and writes `stac.png`. To browse the Item, run
`rcfp serve --stac-item demo-data/data/lagoon-stac.json` and connect the
local viewer.
See the [sample render](../_static/native-demos/stac.png) or try the
[multispectral STAC example](../how-to/stac.md#try-a-multispectral-item).

</details>

<a id="indexed-virtual-mosaics"></a>

## Serve overlapping GeoTIFFs as one mosaic

With regular [`rcfp ingest`](../reference/cli.md#ingest), each dataset key
points to a raster or band. A singleband request for `west / red` selects that
dataset. A request for `east / red` selects the other one.

A virtual mosaic registers both GeoTIFFs under one layer. When a client
requests an area, RCFP finds the files whose footprints intersect it, reads
them onto the same grid, and applies your overlap rule. Use this to serve a
continuous layer across file boundaries while keeping the source files
separate. RCFP can report which file supplied each pixel.

![The combined raster at left and the source of each pixel at right. West supplies the hatched overlap.](../_static/native-demos/mosaic-ownership.svg)

**Quick start.** Register the input files with
[`LayerStore.put()`](../reference/advanced-layers.md#register-and-render-an-existing-rgb-file),
including their overlap rule and read limits. Submit an output grid to
[`LayerApplication.render()`](../reference/advanced-layers.md#render-specifications)
for an image, or call
[`LayerApplication.samples(..., provenance=True)`](../reference/advanced-layers.md#render-specifications)
for values and source IDs.
[Layer definition and render request](../how-to/mosaics.md)

<details>
<summary>Worked demo with two overlapping rasters</summary>

Use two overlapping cutouts of the same red-band raster so the pixel values
within the overlap agree. Install Rasterio (`python -m pip install rasterio`)
to make the cutouts.

Open a [`LayerStore`](../reference/advanced-layers.md#register-and-render-an-existing-rgb-file),
call [`LayerStore.create()`](../reference/advanced-layers.md#register-and-render-an-existing-rgb-file)
to create the catalog, then use a
[`LayerApplication`](../reference/advanced-layers.md#render-specifications)
to inspect the render.

```python
from pathlib import Path
import numpy as np
import rasterio
from rasterio.windows import Window
import rcfp

with rasterio.open("demo-data/data/red.tif") as source:
    for side, column in (("west", 0), ("east", 192)):
        window = Window(column, 0, 320, 512)
        profile = source.profile.copy()
        profile.update(width=320, height=512, transform=source.window_transform(window))
        with rasterio.open(f"{side}.tif", "w", **profile) as target:
            target.write(source.read(1, window=window), 1)

store = rcfp.LayerStore("mosaic.sqlite")
store.create()
store.put("lagoon", {
    "observations": [{"id": side, "assets": {"value": {
        "location": str(Path(f"{side}.tif").resolve())}}, "attributes": {"side": side}}
        for side in ("west", "east")],
    "overlap": "first_valid",
    "mosaic": {"max_sources": 2, "max_reads": 2,
               "max_buffer_bytes": 16777216, "max_source_bytes": 16777216},
})
spec = {
    "bindings": {"v": {"asset": "value", "band": 1}}, "values": "raw",
    "channels": [{"expression": "v", "stretch": [0, 3000]}],
    "coverage": "any_valid", "encoding": "png",
    "grid": {"crs": "EPSG:3857", "bounds": [1371800, 5690900, 1379600, 5698700],
             "size": [256, 256], "resampling": "nearest"},
}
app = rcfp.LayerApplication("mosaic.sqlite")
print(app.plan("lagoon", spec))
_, contributors, owners = app.samples("lagoon", spec, provenance=True)
print(contributors)
coverage = {}
for side in ("west", "east"):
    _, _, single = app.samples("lagoon", {**spec, "selection": {"side": side}},
                               provenance=True)
    coverage[side] = single[0] >= 0
np.savez("mosaic-provenance.npz", owners=owners[0], overlap=coverage["west"] & coverage["east"])
Path("mosaic.png").write_bytes(app.render("lagoon", spec))
del app
```

[`LayerApplication.plan()`](../reference/advanced-layers.md#render-specifications)
selects two sources. Open `mosaic.png` for the combined render.
In `mosaic-provenance.npz`, the ownership array uses `0` for west, `1` for
east, and `-1` for no data. The first-valid rule assigns the overlap to west.

</details>

<a id="python-compute-layers"></a>

## Serve your Python function as map tiles

Register your own Python function as a map layer. RCFP aligns the input bands
to the requested grid and calls your function with NumPy arrays, validity
masks, and request context. Return one numeric value per pixel and a validity
mask. RCFP draws the tile, so you can put an existing model, a library, or a
custom rule on a map without exporting an intermediate GeoTIFF.

The demo registers a layer called `vegetation-score`. Its model multiplies
positive NDVI values by an example weather factor. Brighter areas on the map
have higher scores.

![RCFP calls the Python function you register with aligned values, validity masks, and request context. The function returns a value grid and mask. In the example, the function scales positive NDVI values by a weather factor and RCFP renders the scores as a map.](../_static/native-demos/model-parameters.svg)

**Quick start.** Register the callback and its input bands with
[`ComputeApplication.register()`](../reference/python.md#python-compute-callbacks).
Return a two-dimensional value array and a mask, then serve the application
from your trusted Python host.
[Runnable host and callback contract](../how-to/python-compute.md)

<details>
<summary>Worked demo with a parameterized NumPy model</summary>

Register a trusted NumPy callback with aligned red and near-infrared inputs.
The callback returns a scalar grid and a validity mask. It declares a revision
for an illustrative weather input and accepts a bounded `gain` parameter.

Set up the inputs with
[`LayerStore.create()`](../reference/advanced-layers.md#register-and-render-an-existing-rgb-file)
and [`LayerStore.put()`](../reference/advanced-layers.md#register-and-render-an-existing-rgb-file).
Open a [`ComputeApplication`](../reference/python.md#python-compute-callbacks)
and render each preview with
[`ComputeApplication.request()`](../reference/python.md#python-compute-callbacks).

```python
from pathlib import Path
import numpy as np
import rcfp

store = rcfp.LayerStore("models.sqlite")
store.create()
store.put("satellite", {"observations": [{"id": "lagoon", "assets": {
    band: {"location": str(Path(f"demo-data/data/{band}.tif").resolve())}
    for band in ("red", "nir")}}], "overlap": "first_valid"})

weather_factor = 0.7

def vegetation_score(values, valid, context):
    red, nir = values["red"], values["nir"]
    mask = valid["red"] & valid["nir"] & (nir + red != 0)
    result = np.zeros(red.shape)
    np.divide(nir - red, nir + red, out=result, where=mask)
    return np.maximum(result, 0) * weather_factor * context.parameters["gain"], mask

with rcfp.ComputeApplication("models.sqlite") as host:
    host.register("vegetation-score", vegetation_score, source="satellite", observation="lagoon", version="1",
        inputs={band: {"asset": band, "band": 1, "values": "raw"}
                for band in ("red", "nir")},
        preview_grid={"crs": "EPSG:3857", "bounds": [1371933, 5691890, 1380069, 5700155],
                      "size": [256, 256], "resampling": "nearest"},
        parameters={"gain": {"type": "number", "default": 1, "minimum": 0, "maximum": 1}},
        dependency_revisions={"weather": "illustrative-weather-v1"},
        display={"stretch_range": [0, 1], "colormap": "viridis"})
    route = "/singleband/vegetation-score/lagoon/value/preview.png"
    for name, query in (("model.png", ""), ("model-lower-gain.png", "?gain=0.5")):
        status, _, image, _, _ = host.request("GET", route + query)
        assert status == 200
        Path(name).write_bytes(image)
```

Compare `model.png` with `model-lower-gain.png`. The second render uses
`?gain=0.5` and the same display range and validity mask.
View the [sample model output](../_static/native-demos/model.png) or try the
[runnable WSGI host](../how-to/python-compute.md#register-an-observation-and-model).

</details>

<a id="browser-sdk"></a>

## Add RCFP layers to your own web app

Use the RCFP JavaScript SDK (`@rcfp/sdk`) when you want to show RCFP layers in
your own Leaflet, MapLibre, or OpenLayers app. It lists the available datasets
and builds tile sources for the layer a user selects. You keep your app’s
interface and can populate its layer picker directly from the RCFP server.
Use the built-in explorer for ad hoc browsing.

![The RCFP JavaScript SDK connects an RCFP server to an independent Leaflet app. The SDK discovers available datasets and builds the tile source for the layer selected in the app.](../_static/native-demos/browser-sdk.svg)

**Quick start.** Connect with
[`Client.connect()`](../reference/javascript.md#install-and-discover), list layers with
[`Client.discoverTilesets()`](../reference/native-services.md#discover-a-tileset),
and fetch the selected layer’s manifest with
[`Client.tileJSON()`](../reference/native-services.md#discover-a-tileset).
Add it to your map with
[`leafletTileJSON()`](../reference/native-services.md#discover-a-tileset) or the
adapter for your map library. [SDK imports and integration examples](../reference/javascript.md)

<details>
<summary>Worked demo with the Leaflet layer picker</summary>

Open the [live Leaflet example](https://dionhaefner.github.io/rust-colored-flower-pot/demo/examples/leaflet.html)
or run the bundled version locally.

Start the tile server and open the SDK example.

```sh
rcfp serve -d demo-data/map.sqlite
```

Open <http://127.0.0.1:5000/explore/examples/leaflet.html> and select **lagoon / red**.
Use **View source** to see the imports of
[`Client`](../reference/javascript.md#install-and-discover) and
[`leafletTileJSON`](../reference/native-services.md#discover-a-tileset).
Change the URL's filename to `maplibre.html` or `openlayers.html` to try the
other integrations. The examples bundle their map libraries and work offline.
[Leaflet screenshot](../_static/native-demos/leaflet.png)

</details>

<a id="rendered-publication"></a>

## Deliver map images for apps and reports

This is for web map developers and operators who serve images to other apps.
RCFP renders images from the data and settings a URL refers to. For example,
you might point a dataset called `latest` at a newer satellite acquisition,
or change its default color palette. The same URL can then return a different
image.

On a return visit, the browser can reuse its saved copy if the image is
unchanged. If a report cites a specific map image, pin its revision so the
link never silently serves a different image.

![Two delivery scenarios. A returning viewer keeps their saved image when the map is unchanged. A report link serves the cited image while it matches and reports a mismatch if the rendering has changed.](../_static/native-demos/render-reuse.svg)

**Quick start.** Read `ETag` and `X-RCFP-Revision` from a rendered image response.
Send the ETag in `If-None-Match` to revalidate. To pin the image, append the
revision as `?revision=…` to its URL.
[HTTP examples and cache semantics](../how-to/rendered-caching.md)

<details>
<summary>Worked demo with conditional and pinned requests</summary>

Open a [`NativeApplication`](../reference/python.md#results-and-ownership) and
use [`NativeApplication.request()`](../reference/python.md#results-and-ownership)
to fetch a preview, revalidate it with `If-None-Match`, and fetch the same image
with a pinned `revision` query.

```python
from pathlib import Path
import rcfp

url = "/singleband/lagoon/red/preview.png"
app = rcfp.NativeApplication("demo-data/map.sqlite")
status, _, image, _, headers = app.request("GET", url)
assert status == 200
status, _, body, _, _ = app.request("GET", url, {"If-None-Match": headers["ETag"]})
assert status == 304 and body == b""
pinned = url + "?revision=" + headers["X-RCFP-Revision"]
status, _, same_image, _, pinned_headers = app.request("GET", pinned)
assert status == 200 and same_image == image
assert "immutable" in pinned_headers["Cache-Control"]
Path("published.png").write_bytes(same_image)
print(pinned, pinned_headers["Cache-Control"])
del app
```

The conditional request returns `304` with no body. The pinned response
returns the original image with an immutable cache policy. If the origin's
current render changes, the old revision returns `409`. Retain the source
and catalog snapshot if the old image must remain available from the origin.
[Pinned image in the browser](../_static/native-demos/publication.png)

</details>

<a id="native-operations"></a>

## Check whether tile requests reuse a render

Set worker, queue, and cache limits and inspect the counters to see how RCFP
handles your requests. Comparing raster jobs with render-cache hits tells
you whether a request started another raster job or reused an encoded image.

![Two JSON responses from GET /__terracotta/metrics. After an identical repeat request, submitted stays at 1 and render_cache.hits rises from 0 to 1.](../_static/native-demos/render-counters.svg)

**Quick start.** Run [`rcfp inspect`](../reference/cli.md#inspect-and-create-demo-data)
to check your settings. Start the server with `TC_EXPOSE_METRICS=true` and read
[`/__terracotta/metrics`](../reference/monitoring.md) before and after requests.
[Available counters and settings](../reference/monitoring.md#counters-and-contention)

<details>
<summary>Worked demo with two identical preview requests</summary>

Check the effective worker, queue, and encoded-image cache settings.

```sh
TC_RASTER_WORKERS=2 TC_RASTER_QUEUE_CAPACITY=8 TC_RENDER_CACHE_BYTES=4194304 \
  rcfp inspect -d demo-data/map.sqlite --json
```

Use the same settings to serve the map and expose metrics on loopback.

```sh
TC_EXPOSE_METRICS=true TC_RASTER_WORKERS=2 TC_RASTER_QUEUE_CAPACITY=8 \
  TC_RENDER_CACHE_BYTES=4194304 rcfp serve -d demo-data/map.sqlite
```

Read the counters before and after each of two identical preview requests.
On a fresh server, the first request increments `submitted`. The repeat
increments `render_cache.hits` without submitting another raster job.

```sh
curl -fsS http://127.0.0.1:5000/__terracotta/metrics
curl -fsS -o first.png http://127.0.0.1:5000/singleband/lagoon/red/preview.png
curl -fsS http://127.0.0.1:5000/__terracotta/metrics
curl -fsS -o repeat.png http://127.0.0.1:5000/singleband/lagoon/red/preview.png
curl -fsS http://127.0.0.1:5000/__terracotta/metrics
```

[Sample metrics output](../_static/native-demos/operations.png)

</details>

Contains modified Copernicus Sentinel data 2021.
