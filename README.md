<img src="https://raw.githubusercontent.com/dionhaefner/rust-colored-flower-pot/main/docs/static/rcfp-logo-256.png" alt="RCFP flower-pot logo" width="96" align="right">

# Rust-Colored Flower Pot *(RCFP)*

**Fast, interactive raster maps and web apps from any GeoTIFF catalog**

Serve your raster tiles from a folder of GeoTIFFs, STAC catalog, or S3 buckets, at [Rust speed](#faster-map-navigation). 
Explore imagery in the built-in viewer. Combine bands, map vegetation with NDVI, or publish a mosaic without merging
the source files. Install the whole shebang with `pip install rcfp`.

> [!TIP]
> RCFP started out as a rewrite of [Terracotta](https://github.com/DHI/terracotta). If you already run Terracotta, you can use RCFP as a drop-in replacement – and reuse supported catalogs,
raster paths, and HTTP clients – using the [Terracotta compatibility profile](#keep-your-terracotta-workflow).

[Serve your own GeoTIFFs](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/ingest.html#map-one-geotiff) |
[Migrate from Terracotta](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/upgrade-terracotta.html) |
[Documentation](https://dionhaefner.github.io/rust-colored-flower-pot/) |
[Try the live demo](https://dionhaefner.github.io/rust-colored-flower-pot/demo/) *(served on AWS Lambda, on the free tier)*

![RCFP explorer panning across the Venice lagoon, zooming out two levels as new Sentinel-2 tiles load, and switching between true color and NDVI.](https://raw.githubusercontent.com/dionhaefner/rust-colored-flower-pot/main/docs/static/readme/navigation.gif)

<sub>Contains modified Copernicus Sentinel data 2021.
[Reproduce the captures](https://github.com/dionhaefner/rust-colored-flower-pot/blob/main/docs/tools/readme-media.md).</sub>

## From zero to map

They easiest way to install RCFP is [from PyPI](https://pypi.org/project/rcfp/) using Python 3.12+.
Use the [installation guide](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/install.html)
for Windows PowerShell, supported platforms, or a source build.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install --pre rcfp
rcfp --version
```

Create a ready-to-serve map from the bundled imagery:

```sh
rcfp demo -o demo-data
rcfp serve -d demo-data/map.sqlite
```

In a second terminal, with the same environment active:

```sh
# Explore in the hosted web view
rcfp connect localhost:5000

# Or: explore using a local copy of the web view (works offline)
rcfp connect localhost:5000 --local
```

[First-map tutorial](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/first-map.html) |
[Inspect your own imagery](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/diagnostics.html)

## Keep your Terracotta workflow

RCFP's **`terracotta` profile** is compatible with the latest Terracotta release,
[0.10.1](https://pypi.org/project/terracotta/0.10.1/), for supported public
HTTP, Python, WSGI, and CLI workflows. Supported current catalogs and raster files
need no conversion or re-ingestion.

Try it against a catalog copy on a separate port:

```sh
rcfp --compat-profile terracotta serve -d catalog-copy.sqlite --port 5001
```

| Keep                                                            | Change                                                      |
| --------------------------------------------------------------- | ----------------------------------------------------------- |
| Supported GeoTIFFs, raster paths, and format-0.10 catalogs      | Install RCFP in a separate environment                      |
| Public discovery, metadata, singleband, RGB, and compute routes | Point your HTTP client at the RCFP service                  |
| Documented Python drivers, settings, masked arrays, and futures | Replace `terracotta` import/submodule prefixes with `rcfp`  |
| Supported CLI commands and flags, applicable `TC_*` settings    | Use the `rcfp` command and select the compatibility profile |

Select the profile **before Python imports** with `RCFP_COMPAT_PROFILE=terracotta`.

[Migration and rollback](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/upgrade-terracotta.html) |
[Compatibility trial](https://dionhaefner.github.io/rust-colored-flower-pot/compatibility.html) |
[Support matrix](https://dionhaefner.github.io/rust-colored-flower-pot/reference/support.html)

## Go beyond Terracotta

The default **native profile** adds ways to publish, compute, embed, and operate
raster maps. Each capability has an [end-to-end demo](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/native-demos.html)
using the bundled samples:

| Capability                                                                                                              | What you can do                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **[Logical bands and stored expressions](https://dionhaefner.github.io/rust-colored-flower-pot/reference/layers.html)** | Bind named bands in packed or separate TIFFs, apply scale/offset, and persist derived datasets with display defaults. [Run the demo](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/native-demos.html#logical-bands-and-expressions).                                                      |
| **[STAC sources](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/stac.html)**                              | Serve static catalogs or bounded API search selections, or ingest a resolved snapshot into a keyed catalog. [Run the demo](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/native-demos.html#stac-sources).                                                                                 |
| **[Indexed virtual mosaics](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/mosaics.html)**                | Select overlapping observations by footprint and attributes, bound source/read costs, and inspect per-pixel contributors. [Run the demo](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/native-demos.html#indexed-virtual-mosaics).                                                        |
| **[Python compute layers](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/python-compute.html)**           | Receive aligned NumPy arrays and masks, run your model, and return scalar values for RCFP to render. [Run the demo](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/native-demos.html#python-compute-layers).                                                                               |
| **[Browser SDK](https://dionhaefner.github.io/rust-colored-flower-pot/reference/javascript.html)**                      | Embed maps with typed JavaScript APIs and Leaflet, MapLibre, or OpenLayers integrations; share a view and inspect display pixels. [Run the demo](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/native-demos.html#browser-sdk).                                                            |
| **[Rendered publication](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/rendered-caching.html)**          | Revalidate with ETags, pin immutable image revisions, coalesce requests, and opt into bounded image caching. [Run the demo](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/native-demos.html#rendered-publication).                                                                        |
| **[Native operations](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/resources.html)**                    | Serve without a Python host, set worker/queue/cache budgets, and inspect [metrics](https://dionhaefner.github.io/rust-colored-flower-pot/reference/monitoring.html) and configuration. [Run the demo](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/native-demos.html#native-operations). |

For example, make NDVI a discoverable dataset using the quickstart samples:

```python
import rcfp

store = rcfp.DataStore("vegetation.sqlite")
store.create(["scene", "band"], format="native")
for band in ("red", "nir"):
    store.insert(["lagoon", band], f"demo-data/data/{band}.tif", values="scaled")
store.define(
    ["lagoon", "ndvi"], "(nir-red)/(nir+red)",
    {"nir": ["lagoon", "nir"], "red": ["lagoon", "red"]},
    stretch=[-1, 1], colormap="viridis",
)
```

Run `rcfp serve -d vegetation.sqlite`. The derived layer appears in `/datasets`
and renders through `/singleband/lagoon/ndvi/preview.png` and the usual XYZ routes.
The [native migration guide](https://dionhaefner.github.io/rust-colored-flower-pot/native-migration.html) 
explains API and rendering differences from the compatibility profile.

## Faster map navigation

In a four-core Linux benchmark, native RCFP completed first viewports
**1.7–6.0× faster** and pans **5.2–18.8× faster** than the tested Terracotta and
TiTiler configurations.

| Storage / layer            | First view vs Terracotta | First view vs TiTiler | Pan vs Terracotta | Pan vs TiTiler |
| -------------------------- | -----------------------: | --------------------: | ----------------: | -------------: |
| Local / singleband         |                     5.2× |                  4.7× |             18.8× |          13.3× |
| Local / RGB                |                     5.6× |                  6.0× |              8.7× |           7.3× |
| Remote ranges / singleband |                     2.6× |                  1.7× |              9.2× |           8.5× |
| Remote ranges / RGB        |                     3.3× |                  2.2× |             10.0× |           5.2× |

These measurements cover local files and a controlled remote range origin, with
finished-image caching and prefetch disabled. Ratios describe the measured native
build and workloads; browser paint and actual S3 are not measured in this comparison.
[Absolute timings, fidelity, conditions, and reproduction](https://dionhaefner.github.io/rust-colored-flower-pot/explanation/performance.html#terracotta-and-titiler-navigation-comparison).

On a real end-to-end deployment (using a separate Lambda/private-S3 stack and a real Leaflet map), first views were
about **1.9× faster**, pans **1.17–1.43× faster**, and zooms **1.39–2.12× faster**
than Terracotta for the tested full-scene Sentinel-2 workload.
[Deployed comparison and limits](https://dionhaefner.github.io/rust-colored-flower-pot/explanation/performance.html#deployed-lambda-comparison).

## Find your next step

[Build a catalog](https://dionhaefner.github.io/rust-colored-flower-pot/tutorials/catalog.html) |
[Configure RCFP](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/configure.html) |
[Deploy with WSGI](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/wsgi.html),
[containers](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/container.html), or
[Lambda](https://dionhaefner.github.io/rust-colored-flower-pot/how-to/lambda.html) |
[Contribute](https://dionhaefner.github.io/rust-colored-flower-pot/contributing.html) |
[Run the tests](https://github.com/dionhaefner/rust-colored-flower-pot/blob/main/tests/README.md)

RCFP is [MIT licensed](https://github.com/dionhaefner/rust-colored-flower-pot/blob/main/LICENSE) and builds on
[Terracotta](https://github.com/DHI/terracotta)'s raster-serving workflow.
See [third-party notices](https://github.com/dionhaefner/rust-colored-flower-pot/blob/main/THIRD_PARTY_NOTICES.md) for bundled software and data.
Contributor guidelines and verification practices are in the
[maintenance guide](https://dionhaefner.github.io/rust-colored-flower-pot/maintaining.html).
