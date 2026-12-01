# Ingest existing rasters

Use CLI ingestion when filenames encode your keys. Use Python when metadata
comes from a manifest, directory hierarchy, or external database. Ingestion
registers paths and computes metadata. It does not upload or duplicate raster
files. Make those paths reachable by the serving process.

## Map one GeoTIFF

With [RCFP installed](install.md), save this as `register.py` in a writable
directory. Replace `my-image.tif` with one of your GeoTIFFs, using an absolute
path if the file is elsewhere. Choose a new catalog filename for each trial.

```python
from pathlib import Path
import rcfp

store = rcfp.DataStore("my-map.sqlite")
store.create(["scene", "band"])
store.insert(["my-scene", "band1"], Path("my-image.tif").resolve(strict=True))
```

```sh
python register.py
rcfp serve -d my-map.sqlite
```

Leave the server running and use the same environment in a second terminal:

```sh
rcfp connect localhost:5000 --local
```

Use the port printed by `serve` if it differs. Choose **my-scene / band1** in
**Layers** to display the first band. Open **Details** to see its metadata or
use **Style** to adjust the contrast. For a multiband file, see
[binding physical bands to names](../reference/layers.md#ingest-existing-imagery).

## Match filenames

```sh
rcfp inspect -r '/data/{scene}_{band}.tif' -o catalog.sqlite --rgb-key band
rcfp ingest '/data/{scene}_{band}.tif' -o catalog.sqlite --rgb-key band
rcfp serve -d catalog.sqlite
```

Inspection shows the actual catalog destination, ordered keys and selected
rasters without writing the catalog. It also explains missing overviews and
configuration origins. See [diagnostics](diagnostics.md) for JSON output and
explicit render/remote probes.

Quote the pattern so the shell does not expand it. Named braces create ordered
keys. `{}` ignores a field. `--rgb-key` places the band key last for RGB/compute
selection. Key matches are alphanumeric: a filename `S2_2021-06-29_red.tif` will
not match `{scene}_{date}_{band}.tif`. Split the date into keys, normalize filenames,
or use Python. Inspect `/keys` and `/datasets` before serving production traffic.

`--skip-existing` preserves already registered key tuples. `--skip-metadata`
defers metadata computation and can make the first render slower. Writable
catalogs may fill missing metadata later. Precompute metadata before publishing
a read-only remote snapshot. Use [CLI reference](../reference/cli.md) for all flags.

In native mode, the ordered key names must match an existing catalog, and all
matched inserts commit together. A failure rolls back the ingest. A new catalog
can remain empty. Replacing a registration with `--skip-metadata` removes its old
metadata, so lazy fill describes the new raster. The write transaction can remain
open during metadata computation. The `terracotta` profile instead warns
on key-name mismatches, writes positionally, commits each successful insert, and
can retain previous metadata when replacing without new metadata.

## Register files from a manifest

Use `DataStore.insert` as above for each keyed path in your manifest.
Individual calls commit separately. Use
`DataStore.batch` for an atomic insert/delete batch. Each operation has its own
`operation`, `keys`, and `raster` fields as described in
[the native Python reference](../reference/python.md). A compatibility driver
connection context does not make all of its operations one atomic transaction.
