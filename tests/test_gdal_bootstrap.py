"""Verify that interrupted archive downloads can recover safely."""

import hashlib
import io
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

BOOTSTRAP = Path(__file__).resolve().parents[1] / "packaging/bootstrap-gdal.py"
download = runpy.run_path(str(BOOTSTRAP))["download"]
PAYLOAD = b"locked archive content"
PACKAGE = {
    "filename": "gdal.conda",
    "subdir": "osx-arm64",
    "sha256": hashlib.sha256(PAYLOAD).hexdigest(),
    "size": len(PAYLOAD),
}


class GDALDownloadTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.cache = Path(directory.name)
        self.archive = self.cache / PACKAGE["subdir"] / PACKAGE["filename"]

    def test_read_timeout_restarts_download_and_caches_verified_bytes(self):
        response = io.BytesIO()
        with (
            patch.object(response, "read", side_effect=[b"partial", TimeoutError()]),
            patch(
                "urllib.request.urlopen", side_effect=[response, io.BytesIO(PAYLOAD)]
            ) as request,
            patch("time.sleep"),
            patch("sys.stderr", new_callable=io.StringIO),
        ):
            self.assertEqual(download(PACKAGE, self.cache), self.archive)
            self.assertEqual(self.archive.read_bytes(), PAYLOAD)
            self.assertEqual(download(PACKAGE, self.cache), self.archive)
        self.assertEqual(request.call_count, 2)
        self.assertEqual(list(self.archive.parent.iterdir()), [self.archive])

    def test_gives_up_after_three_timeouts(self):
        with (
            patch("urllib.request.urlopen", side_effect=TimeoutError()) as request,
            patch("time.sleep"),
            patch("sys.stderr", new_callable=io.StringIO),
            self.assertRaisesRegex(RuntimeError, "download failed after 3 attempts"),
        ):
            download(PACKAGE, self.cache)
        self.assertEqual(request.call_count, 3)
        self.assertEqual(list(self.archive.parent.iterdir()), [])

    def test_never_caches_a_checksum_mismatch(self):
        with (
            patch(
                "urllib.request.urlopen", return_value=io.BytesIO(b"x" * len(PAYLOAD))
            ) as request,
            self.assertRaisesRegex(RuntimeError, "checksum or size mismatch"),
        ):
            download(PACKAGE, self.cache)
        request.assert_called_once()
        self.assertEqual(list(self.archive.parent.iterdir()), [])
