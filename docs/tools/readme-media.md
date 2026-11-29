# Reproduce the feature previews

The [feature demos](../tutorials/native-demos.md) use self-contained SVGs.
The capture script builds them from the worked demos, embedding the original
map renders and browser capture where needed. It draws the mosaic ownership
map from the returned pixel-source arrays and records actual cache counters.
The README capture uses a full 10 m Sentinel-2 scene. The optional animation
uses edited playback timing.

Use a current RCFP wheel, matching native bundle, and the documentation test
dependencies in `docs/requirements-test.txt`. The capture runs on Linux with
Chromium. From the repository root:

```sh
python -m playwright install chromium
python docs/tools/readme_media.py \
  --binary dist/bundle/bin/rcfp \
  --work build/readme-capture \
  --assets docs/static/readme \
  --features docs/_static/native-demos
```

Use a fresh work directory. The script verifies the rasters against their
pinned checksums and starts two loopback servers. Pass `--sources PATH` to
reuse downloaded rasters named as in `tests/fixtures/navigation.json`.
Browser requests stay on loopback. Review the still, animation, and screenshots
before committing. The work directory contains sample frames, service logs,
and a source and response report.

Contains modified Copernicus Sentinel data 2021.
