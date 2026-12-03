"""Select CI checks from the cumulative pull request diff."""

import json
import os
import subprocess

BASELINE = {"python", "native", "integration", "wheel_tests", "browser", "docs", "sdk"}
FULL = BASELINE | {"full", "large_raster", "wheel_python_matrix", "sdk_matrix"}
RUST = {"native", "integration", "wheel_tests", "browser"}


def checks_for(path):
    if path == "AGENTS.md" or path.lower().startswith(
        (
            ".github/issue_template/",
            ".github/pull_request_template/",
            ".github/pull_request_template.",
        )
    ):
        return set()
    if path.startswith("docs/examples/data/") or path in {
        "src/diagnostics.rs",
        "tests/diagnostic_contracts.py",
    }:
        return RUST | {"docs"}
    if path.startswith("docs/") or path in {
        "README.md",
        "tests/README.md",
        "tests/cli_contracts.py",
        "tests/native_demos.py",
    }:
        return {"docs"}
    if (
        path.startswith(("js/sdk/", "packaging/sdk/", "tests/sdk_"))
        or path == "packaging/verify-sdk-release.mjs"
    ):
        return {"sdk", "sdk_matrix", "browser"}
    if path.startswith("src/assets/client/") or path in {
        "tests/browser_contracts.py",
        "tests/viewer_helpers.py",
    }:
        return {"browser"}
    if path.startswith("packaging/demo/") or path == "tests/demo_contracts.py":
        return {"python", "docs", "browser"}
    if path.startswith(
        ("packaging/cloud-test/", "packaging/ec2-comparison/", "tests/map_session")
    ) or path in {"tests/benchmarks/map-session.html", "tests/cloud_test_contracts.py"}:
        return {"python"}
    if path.startswith("python/rcfp/") or path == "python/rcfp_cli.py":
        return {"python", "wheel_tests", "wheel_python_matrix", "browser"}
    if path in {"src/ffi.rs", "src/lambda.rs"}:
        return FULL
    if path.startswith("src/raster/") or path == "src/raster.rs":
        return RUST | {"large_raster"}
    if path.startswith("src/"):
        return RUST
    if path.startswith("tests/test_") and path.endswith(".py"):
        return {"python"}

    return FULL


def select(paths):
    selected = set()
    for path in paths:
        selected.update(checks_for(path))
    return selected


def main():
    if os.environ["EVENT_NAME"] == "pull_request":
        base = os.environ["PR_BASE"]
        head = os.environ["PR_HEAD"]
        changes = subprocess.check_output(
            [
                "git",
                "diff",
                "--name-only",
                "--no-renames",
                "-z",
                f"{base}...{head}",
                "--",
            ]
        )
        selected = select(os.fsdecode(path) for path in changes.split(b"\0") if path)
    else:
        selected = FULL if os.environ["FULL_REQUESTED"] == "true" else BASELINE

    plan = {check: check in selected for check in sorted(FULL)}
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"plan={json.dumps(plan)}", file=output)
    print("Selected checks:", ", ".join(sorted(selected)) or "none")


if __name__ == "__main__":
    main()
