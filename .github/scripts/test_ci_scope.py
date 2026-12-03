import unittest

from ci_scope import BASELINE, FULL, select


class ScopeTests(unittest.TestCase):
    def test_isolated_changes_select_relevant_checks(self):
        cases = {
            "AGENTS.md": set(),
            ".github/ISSUE_TEMPLATE/bug.md": set(),
            "docs/how-to/install.md": {"docs"},
            "README.md": {"docs"},
            "js/sdk/index.js": {"sdk", "sdk_matrix", "browser"},
            "src/assets/client/viewer.js": {"browser"},
            "src/expressions.rs": {"native", "integration", "wheel_tests", "browser"},
            "src/raster/tiff.rs": {
                "native",
                "integration",
                "wheel_tests",
                "browser",
                "large_raster",
            },
            "python/rcfp/compute.py": {
                "python",
                "wheel_tests",
                "wheel_python_matrix",
                "browser",
            },
        }
        for path, expected in cases.items():
            with self.subTest(path=path):
                self.assertEqual(select([path]), expected)

    def test_mixed_changes_combine_checks(self):
        self.assertEqual(
            select(["docs/how-to/install.md", "js/sdk/index.d.ts", "AGENTS.md"]),
            {"docs", "sdk", "sdk_matrix", "browser"},
        )

    def test_shared_and_unclassified_paths_use_the_full_suite(self):
        for path in (
            "Cargo.lock",
            "pyproject.toml",
            "python/native.c",
            "src/ffi.rs",
            "packaging/hatch_build.py",
            ".github/workflows/ci.yml",
            "tests/fixtures/corpus/red.tif",
            "new-directory/new-file",
        ):
            with self.subTest(path=path):
                self.assertEqual(select(["docs/index.md", path]), FULL)

    def test_embedded_documentation_fixtures_run_runtime_checks(self):
        checks = select(["docs/examples/data/red.tif"])
        self.assertTrue({"native", "integration", "wheel_tests", "docs"} <= checks)
        self.assertTrue(checks <= BASELINE)
