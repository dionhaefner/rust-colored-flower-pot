"""Check baseline acceptance with controlled pytest outcomes."""

import io
import json
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import upstream


class ReferenceBaseline(unittest.TestCase):
    def test_logging_cases_can_pass_or_fail(self):
        for failures, accepted in (
            ((), True),
            (("test_logging_visible[debug]",), True),
            (("test_logging_visible[debug]", "test_logging_visible[info]"), True),
            (("test_other_case",), False),
        ):
            with self.subTest(failures=failures), tempfile.TemporaryDirectory() as work:
                self.assert_baseline(Path(work) / "out", failures, accepted)

    def assert_baseline(self, out, failures, accepted):
        arguments = [
            "upstream.py",
            "--reference-python=python",
            "--mysql-server=unused",
            "--postgresql-server=unused",
            f"--out={out}",
        ]

        def run_reference(command, **_kwargs):
            cases = ET.Element("testsuite")
            for name in failures:
                case = ET.SubElement(cases, "testcase", name=name)
                ET.SubElement(case, "failure")
            for index in range(528 - len(failures)):
                ET.SubElement(cases, "testcase", name=f"test_case_{index}")
            ET.ElementTree(cases).write(out / "junit.xml")
            return subprocess.CompletedProcess(command, int(bool(failures)))

        with (
            patch("sys.argv", arguments),
            patch.object(upstream.subprocess, "run", side_effect=run_reference),
            redirect_stdout(io.StringIO()),
        ):
            if accepted:
                upstream.main()
            else:
                with self.assertRaisesRegex(AssertionError, "suite changed"):
                    upstream.main()
        report = json.loads((out / "report.json").read_text())
        self.assertEqual(report["accepted"], accepted)
        self.assertEqual(report["passed"], 528 - len(failures))
