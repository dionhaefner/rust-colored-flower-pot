"""Process cleanup for installed CLI checks."""

import subprocess
import sys


def stop_cli_server(process):
    if sys.platform == "win32" and process.poll() is None:
        # The native server inherits the launcher's pipes on Windows.
        subprocess.run(
            ["taskkill", "/PID", str(process.pid), "/T", "/F"],
            capture_output=True,
            timeout=5,
            check=False,
        )
    process.terminate()
    try:
        process.communicate(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.communicate(timeout=5)
