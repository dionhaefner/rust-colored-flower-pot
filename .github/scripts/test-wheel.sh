#!/usr/bin/env bash
# Run a group of contracts with the interpreter that installed the wheel.
set -euo pipefail

suite=${1:?expected a suite}
wheel_python=${2:?expected the installed Python path}
wheel=${3:?expected the wheel path}
platform=${4:?expected the target platform}

report=build/ci/wheel-tests
mkdir -p "$report"

case "$suite" in
contracts)
    if [[ "$platform" == linux-x86_64 && ${WHEEL_PYTHON_VERSION:-} == 3.12 ]]; then
        "$wheel_python" -m pip install coverage==7.10.7
        "$wheel_python" -m coverage run --branch --source=rcfp \
            tests/contract_suite.py --wheel "$wheel" --out "$report/contracts"
        mkdir -p "$report/coverage"
        "$wheel_python" -m coverage json -o "$report/coverage/python.json"
        "$wheel_python" -m coverage xml -o "$report/coverage/python.xml"
        "$wheel_python" tests/coverage-summary.py python "$report/coverage/python.json" \
            >>"${GITHUB_STEP_SUMMARY:-/dev/stdout}"
    else
        "$wheel_python" tests/contract_suite.py --wheel "$wheel" --out "$report/contracts"
    fi
    "$wheel_python" tests/remote_contracts.py --out "$report/remote"
    ;;
compatibility)
    export RCFP_COMPAT_PROFILE=terracotta
    TC_RUST_MERCATOR_FAST=1 TC_PREFETCH_TILE_RING=1 TC_RUST_UTM_FAST=1 \
        "$wheel_python" tests/compatibility_contracts.py \
        --wheel "$wheel" --out "$report/compatibility"
    "$wheel_python" tests/remote_contracts.py --out "$report/remote-compatibility"
    ;;
reference)
    reference_python=.venv-reference/bin/python
    RCFP_COMPAT_PROFILE=terracotta \
        TC_RUST_MERCATOR_FAST=1 TC_PREFETCH_TILE_RING=1 TC_RUST_UTM_FAST=1 \
        "$wheel_python" tests/compatibility_contracts.py \
        --wheel "$wheel" --reference-python "$reference_python" \
        --out "$report/compatibility-reference"
    python tests/reference/compatibility.py \
        --candidate-python "$wheel_python" --reference-python "$reference_python" \
        --out "$report/compatibility-upstream"
    ;;
features)
    binary=$("$wheel_python" -I tests/wheel_smoke.py --binary)
    "$wheel_python" tests/platform_smoke.py --out "$report/platform"
    "$wheel_python" tests/stac_contracts.py --wheel "$wheel" --out "$report/stac"
    "$wheel_python" tests/layer_contracts.py \
        --binary "$binary" --wheel "$wheel" --out "$report/layers"
    "$wheel_python" tests/catalog_contracts.py \
        --binary "$binary" --wheel "$wheel" --out "$report/catalog"

    # Linux x86-64 runs these suites with Chromium in the browser and docs jobs.
    if [[ "$platform" != linux-x86_64 ]]; then
        "$wheel_python" tests/stac_serving.py \
            --binary "$binary" --wheel "$wheel" --out "$report/stac-serving"
        "$wheel_python" tests/diagnostic_contracts.py \
            --binary "$binary" --out "$report/diagnostics"
        "$wheel_python" tests/native_services.py \
            --binary "$binary" --wheel "$wheel" --out "$report/native-services"
        "$wheel_python" tests/python_compute_contracts.py \
            --wheel "$wheel" --out "$report/python-compute"
    fi
    ;;
*)
    echo "unknown wheel test suite: $suite" >&2
    exit 2
    ;;
esac
