"""Check Python VCS versions with interleaved Python and SDK release tags."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from hatchling.metadata.core import ProjectMetadata
from hatchling.plugin.manager import PluginManager

ROOT = Path(__file__).resolve().parents[1]


class ReleaseVersioning(unittest.TestCase):
    def test_independent_release_tags(self):
        with tempfile.TemporaryDirectory() as directory:
            repo = Path(directory)
            (repo / "pyproject.toml").write_bytes(
                (ROOT / "pyproject.toml").read_bytes()
            )

            def git(*args):
                subprocess.run(
                    ["git", *args], cwd=repo, check=True, capture_output=True
                )

            def commit(text):
                (repo / "file.txt").write_text(text)
                git("add", "file.txt")
                git(
                    "-c",
                    "core.hooksPath=/dev/null",
                    "commit",
                    "--no-gpg-sign",
                    "--quiet",
                    "-m",
                    "Version fixture",
                )

            def version():
                return ProjectMetadata(str(repo), PluginManager()).original_version

            git("init", "--quiet")
            git("config", "user.name", "Release fixture")
            git("config", "user.email", "fixture@example.test")
            git("add", "pyproject.toml")
            commit("first")
            git("tag", "v2.3.4")
            self.assertEqual(version(), "2.3.4")
            commit("second")
            baseline = version()
            self.assertTrue(baseline.startswith("2.3.5.dev1+"), baseline)
            git("tag", "sdk-v9.0.0")
            self.assertEqual(version(), baseline)
            git("tag", "sdk-v9.0.1-rc.1")
            self.assertEqual(version(), baseline)
            git("tag", "v2.4.0.rc1")
            self.assertEqual(version(), "2.4.0rc1")
            git("tag", "sdk-v9.1.0")
            self.assertEqual(version(), "2.4.0rc1")
            git("tag", "v2.4.0")
            verifier = ROOT / "packaging" / "verify-release.py"
            for tag, expected in (("v2.4.0.rc1", "2.4.0rc1"), ("v2.4.0", "2.4.0")):
                resolved = subprocess.check_output(
                    [sys.executable, verifier, tag], text=True
                ).strip()
                with patch.dict(os.environ, SETUPTOOLS_SCM_PRETEND_VERSION=resolved):
                    self.assertEqual(version(), expected)

    def test_release_verifier_rejects_local_versions(self):
        verifier = ROOT / "packaging" / "verify-release.py"
        result = subprocess.run(
            [sys.executable, verifier, "v1.0.0+rc1"],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("release tag must be", result.stderr)


if __name__ == "__main__":
    unittest.main()
