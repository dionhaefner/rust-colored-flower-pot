# Contribute and maintain documentation

Install the source or the exact wheel you want to document in a virtual
environment. Install the pinned documentation dependencies separately:

```sh
python -m pip install -r docs/requirements.txt -r docs/requirements-test.txt
python docs/tools/generate_reference.py
python -m sphinx -n -W --keep-going -b html docs docs/_build/html
python docs/tools/check_links.py docs/_build/html
python docs/tools/verify.py --html docs/_build/html --out build/docs-checks
python -m http.server --directory docs/_build/html 8000
```

The last command serves a local preview at `http://127.0.0.1:8000`. Reference
extraction uses the installed artifact, including Hatch VCS package metadata.
The HTML build uses the extracted snapshots and does not import native RCFP,
start services, require credentials, or download imagery. After dependencies are
installed, that rendering step works offline. Re-extract snapshots whenever
you change the documented artifact.

`generate_reference.py --check` fails if CLI help, defaults, public Python
signatures, palettes, HTTP specification, or package version differ from the
installed artifact. Example checks exercise real images, HTTP, WSGI, catalog
backup/restore, compatibility/native workflows, and a Lambda event. Optional
`--reference-python` adds Terracotta read/write/migration rehearsal. It must point
to an environment with Terracotta 0.10.1 installed. Browser checks live in
`docs/tools/browser_check.py` and require the pinned browser-test dependencies:

```sh
python -m pip install -r docs/requirements-test.txt
python -m playwright install chromium
python docs/tools/browser_check.py --html docs/_build/html --out build/docs-browser
```

Use fresh output directories for verification runs. The full wheel matrix also
runs the examples on each supported OS and Python version, including the scripts
behind the POSIX and PowerShell instructions.

Write each page for one reader need: guided learning in tutorials, task completion
in how-to guides, exact interfaces in reference, understanding in explanation.
Use [Diátaxis](https://diataxis.fr/) to choose a form, not to fill directories with
placeholders. Include canonical runnable files instead of maintaining duplicate
scripts in prose. Use fresh temporary outputs, meaningful expected results,
complete prerequisites, alt text, and explicit data attribution.

Update reference and migration differences in the same change as a public API
change. Keep release notes about observable behavior. Version/profile/catalog
identities must remain separate. State evidence scope beside performance and
support claims. Review both the first-use journey and Terracotta migration when
changing installation, settings, rendering, storage, or deployment.

## Repository checks

For code or test contributions, start with a focused issue and a small
reproduction. Read the repository `AGENTS.md` and the
[implementation constraints](maintaining.md) before changing shared behavior. `tests/README.md` maps each behavior to
its maintained runner. Keep acquired data and generated reports in ignored
storage. Include exact artifact/input identities and separate unavailable checks
from passes. The [public corpus](explanation/raster-corpus.md) describes fixture
provenance, independent expectations, and contribution requirements. Support and
ownership expectations are in the [maintenance policy](support-policy.md).

Install `pre-commit` and run `pre-commit install`, then
`pre-commit run --all-files`. Hooks format Rust, Python, C, shell, maintained
Markdown/YAML/JSON/HTML/CSS/JavaScript and lint applicable source. Rust hooks use
`rust-toolchain.toml` with rustfmt/clippy components. See the repository's
`tests/README.md` for product-test commands. Docs smoke complements those suites.

## Continuous integration

Open **CI** in GitHub Actions for routine feedback. Pull requests and pushes to
`main` run Rust and Python tests, Node 22 SDK checks, raster and SQL integration,
and Linux x86-64 wheel tests on Python 3.12. Docs and Chromium consume that same
repaired wheel. A new push to a pull request cancels its superseded CI run.

The weekly run adds all five wheel targets on Python 3.12–3.14, the native
platform and Lambda matrices, Node 20 and 24, the installed Terracotta comparison,
source archive installation, and BigTIFF and sustained-load tests. Select
**Run workflow** with **full** enabled to run that set on demand. A full manual
run also checks external documentation links. Separate workflows check the
Lambda demo and cloud host packaging on relevant pull requests and on demand.

Use the job name to locate a failure. Unit tests run through Cargo and
`unittest`. Installed-wheel and browser contracts have named steps and attach
reports or screenshots to the run. The [test guide](https://github.com/dionhaefner/rust-colored-flower-pot/blob/main/tests/README.md)
lists local commands. A passing job supplies evidence for the named artifact,
runtime, or behavior. The [support matrix](reference/support.md) describes the
limits of that evidence, including deployments that require real services.

## Documentation hosting

The root `.readthedocs.yaml` configures a versioned Sphinx build from the matching
source/artifact, using [Read the Docs configuration](https://docs.readthedocs.com/platform/stable/config-file/v2.html).
An owner connects the repository, enables release tags and development previews,
and chooses the canonical URL in the hosting service. Preserve immutable
release versions and show the documented package version in the sidebar. Configuring builds
locally does not itself create an account connection or publish a site.

## Publish the Python package

Tag a commit on `main` as `vMAJOR.MINOR.PATCH` for a final release or
`vMAJOR.MINOR.PATCH.rcN` for a release candidate. Both tags run the
full CI test set against the tagged commit and publish the tested wheels and
source archive to PyPI using the `pypi` environment. A tag such as `v1.0.0.rc1` publishes the package
version `1.0.0rc1`. The triggering tag determines the package version even when
the candidate and final tags point to the same commit. To try that specific
candidate, install it with `python -m pip install rcfp==1.0.0rc1`.
