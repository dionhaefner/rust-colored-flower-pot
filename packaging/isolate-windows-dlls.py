"""Give bundled Windows SQLite and OpenSSL DLLs private loader names."""

import argparse
from pathlib import Path

import pefile


def isolate(runtime: Path) -> None:
    lib = runtime / "lib"
    replacements = {
        b"sqlite3.dll": b"rcfsql3.dll",
        b"libcrypto-3-x64.dll": b"rcfcrypto-3-x64.dll",
        b"libssl-3-x64.dll": b"rcfssl-3-x64.dll",
    }
    for path in [*lib.glob("*.dll"), (runtime / "bin/rcfp.exe")]:
        with pefile.PE(data=path.read_bytes(), fast_load=True) as image:
            image.parse_data_directories(directories=[1, 13])
            changed = False
            for directory, member in (
                ("DIRECTORY_ENTRY_IMPORT", "Name"),
                ("DIRECTORY_ENTRY_DELAY_IMPORT", "szName"),
            ):
                for entry in getattr(image, directory, []):
                    replacement = replacements.get(entry.dll.lower())
                    if replacement is None:
                        continue
                    # Keep the existing PE string offsets and terminating NUL.
                    if len(replacement) != len(entry.dll) or not image.set_bytes_at_rva(
                        getattr(entry.struct, member), replacement
                    ):
                        raise RuntimeError(f"could not rename {entry.dll!r} in {path}")
                    changed = True
            if changed:
                path.write_bytes(image.write())
    for path in lib.glob("*.dll"):
        if replacement := replacements.get(path.name.lower().encode()):
            path.rename(path.with_name(replacement.decode("ascii")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path)
    isolate(parser.parse_args().runtime)
