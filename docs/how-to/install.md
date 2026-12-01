# Install RCFP

Use CPython 3.12–3.14. Install from [PyPI](https://pypi.org/project/rcfp/)
and let pip select the wheel for your platform. Release targets are Linux
x86-64 and ARM64, macOS Intel and Apple Silicon, and Windows x86-64. The files
for each release show the exact platform tags, including Linux glibc and macOS
version requirements. See [platform support](../reference/support.md).

## Install a wheel

Create an isolated environment. The commands allow a preview release and
require a prebuilt RCFP wheel. If pip cannot find a wheel, check the release
files and your Python version, or follow the source build below.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install --pre --only-binary=rcfp rcfp
rcfp --version
rcfp --help
```

On Windows PowerShell:

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python.exe -m pip install --pre --only-binary=rcfp rcfp
.venv\Scripts\rcfp.exe --version
.venv\Scripts\rcfp.exe --help
```

Wheels bundle the native executable, shared core, and GDAL/PROJ libraries and data.
Installation also supplies NumPy for array workflows. If you use an unactivated
Windows environment, run `rcfp` as `.venv\Scripts\rcfp.exe` and `python` as
`.venv\Scripts\python.exe` in the examples. Continue to
[your first map](../tutorials/first-map.md).

For a specific version, use `rcfp==VERSION` in the install command. To use a
downloaded wheel, pass its exact filename to `python -m pip install`.

## Install from source

From a source checkout or extracted source archive, with a C/C++ compiler and
Python headers available:

```sh
python -m pip install .
rcfp --help
```

The build uses Hatch and Hatch VCS for package versioning. Its pinned Rustup
helper obtains the Rust toolchain in `rust-toolchain.toml`. The first build also
downloads Python/Cargo dependencies and checksum-locked conda-forge native
runtime archives. It does not create a conda environment. The current toolchain
is Rust 1.91.1. A source-built wheel inherits the native requirements of its build
host. Release wheel repair determines the advertised platform tag.

For a reusable artifact:

```sh
python -m pip wheel --no-deps . --wheel-dir dist
```

Install the exact resulting wheel file. Use `RCFP_GDAL_CACHE` to reuse
verified native archives, `RCFP_GDAL_PREFIX` for an existing GDAL/PROJ prefix, and
`RCFP_CARGO_OFFLINE=1` when the Cargo registry is already cached. Fully offline
builds also require the Python build dependencies and native archives to be
available. `--no-build-isolation` alone does not supply them.

For contributor-only editable installation use `python -m pip install -e .`.
Reinstall after changing Rust/C code or the native runtime. Start
[your first map](../tutorials/first-map.md) when the version/help checks pass.

If a source or editable build fails, the final `RCFP ... failed` message names
the build step, command, and exit status. Read the Cargo/compiler diagnostics
immediately above it for the cause. Check the toolchain in `rust-toolchain.toml`,
your C/C++ compiler, and Python development headers. If Cargo cannot fetch an
uncached dependency while offline, unset `RCFP_CARGO_OFFLINE` and retry with
network access.
