"""Check that the Python adapter and native runtime load from the expected install."""

from __future__ import annotations

import argparse
import sqlite3  # noqa: F401 - load the host SQLite before the bundled runtime
import ssl  # noqa: F401 - load the host OpenSSL before the bundled runtime
import sys
import tempfile
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--editable-root", type=Path)
    parser.add_argument("--install-root", type=Path, default=Path(sys.prefix))
    parser.add_argument(
        "--binary", action="store_true", help="Print the native CLI path"
    )
    args = parser.parse_args()

    import rcfp

    runtime = rcfp._RUNTIME_ROOT
    if args.binary:
        print(runtime / "bin" / ("rcfp.exe" if sys.platform == "win32" else "rcfp"))
        return

    install_root = args.install_root.resolve()
    module_root = args.editable_root.resolve() if args.editable_root else install_root
    module = Path(rcfp.__file__).resolve()
    extension = Path(rcfp._native.__file__).resolve()
    assert module.is_relative_to(module_root), module
    assert extension.is_relative_to(install_root), extension
    expected_suffix = ".pyd" if sys.platform == "win32" else ".abi3.so"
    assert extension.name.endswith(expected_suffix), extension
    assert runtime.is_dir(), runtime

    if not args.editable_root:
        raster = Path(__file__).resolve().parent / "fixtures/corpus/red.tif"
        assert rcfp.compute_metadata(raster)["valid_percentage"] > 0

    with tempfile.TemporaryDirectory() as directory:
        missing = Path(directory) / "missing.tif"
        try:
            rcfp.compute_metadata(missing)
        except rcfp.RcfpError:
            pass
        else:
            raise AssertionError(f"opened missing raster: {missing}")

    print(f"Loaded {module} and {extension}")


if __name__ == "__main__":
    main()
