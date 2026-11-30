"""Keep shared-library lookup names without packaging unused symlink aliases."""

from __future__ import annotations

import argparse
import subprocess
from collections import defaultdict
from pathlib import Path


def compact_library_links(directory: Path, needed: set[str]) -> None:
    """Store one payload per symlink group unless loaders need multiple names."""
    aliases = defaultdict(list)
    for path in sorted(directory.iterdir()):
        if path.is_symlink() and path.is_file():
            target = path.resolve()
            if target.parent == directory:
                aliases[target].append(path)

    for target, links in aliases.items():
        required = [link for link in links if link.name in needed]
        if required and target.name not in needed:
            destination = required[0]
            destination.unlink()
            target.rename(destination)
            target = destination
        for link in links:
            if link != target:
                link.unlink()
                if link.name in needed:
                    link.symlink_to(target.name)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path)
    parser.add_argument("extension", type=Path)
    args = parser.parse_args()
    libraries = args.runtime.resolve() / "lib"
    needed = set()
    for path in (args.extension, args.runtime / "bin/rcfp", *libraries.iterdir()):
        if path.is_symlink() or not path.is_file():
            continue
        with path.open("rb") as stream:
            if stream.read(4) != b"\x7fELF":
                continue
        needed.update(
            subprocess.check_output(
                ["patchelf", "--print-needed", str(path)], text=True
            ).splitlines()
        )
    compact_library_links(libraries, needed)


if __name__ == "__main__":
    main()
