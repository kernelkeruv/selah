#!/usr/bin/env bash
# Real entry points with disposable data, synthetic audio and isolated displays.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
export OMP_NUM_THREADS=2 MKL_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1
mode=${1:---all}
case "$mode" in
    --cli|--all|--train) ;;
    --system) export SELAH_BARE_TEST=yes ;;
    *) echo "Use --cli, --system, --all or --train." >&2; exit 2 ;;
esac
if [[ -n "${SELAH_ARTIFACTS:-}" ]]; then
    mkdir -p "$SELAH_ARTIFACTS"
    SELAH_ARTIFACTS=$(realpath "$SELAH_ARTIFACTS")
    export SELAH_ARTIFACTS
fi
python3 -EsBu tests/cli.py
if [[ "$mode" == --cli ]]; then exit 0; fi
for file in extension/*.js extension/reader/*.js docs/*.js tests/*.cjs; do node --check "$file"; done
python3 -EsBu tests/desktop.py
node tests/guide.cjs
node tests/chrome.cjs
# Reproduce Load unpacked on the parent folder as well as the extension itself.
if [[ -z "${SELAH_EXTENSION_DIRECTORY:-}" ]]; then
    SELAH_EXTENSION_DIRECTORY="$PWD" node tests/chrome.cjs
fi
node tests/layout.cjs
node tests/formatting.cjs
node tests/ranges.cjs
node tests/lifecycle.cjs
python3 -EsBu tests/virtual-display.py --screen
python3 -EsBu tests/virtual-display.py
if [[ "$mode" == --system ]]; then exit 0; fi

# Optional tests use only a locally installed runtime and public base weights.
runtime="$HOME/.local/share/selah/runtime"
if [[ ! -x "$runtime/venv/bin/python" ]]; then runtime="$HOME/.local/share/revelation-reader/narration"; fi
py="$runtime/venv/bin/python"
if [[ ! -x "$py" || ! -f "$runtime/base/voice.onnx" ]]; then
    if [[ "$mode" == --train ]]; then echo "Install the optional trainer first." >&2; exit 1; fi
    echo "Base suite passed. Neural voice tools are optional."
    exit 0
fi
"$py" -EsBu tests/native.py
if ! "$py" -EsB -c 'import sys; sys.path.insert(0,"engine"); from profiles import tools_ready; sys.exit(0 if tools_ready() else 1)'; then
    if [[ "$mode" == --train ]]; then echo "The optional trainer is incomplete." >&2; exit 1; fi
    echo "Neural suite passed. Personal training is optional."
    exit 0
fi
scratch=$(mktemp -d -t selah-suite-XXXXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
export SELAH_FIXTURES="$scratch/fixtures"
mkdir -p "$SELAH_FIXTURES"
"$py" -EsBu tests/fixtures.py "$SELAH_FIXTURES"
python3 -EsBu tests/voice-cli.py
if [[ "$mode" == --train ]]; then
    node tests/studio.cjs --train
    # Keep the update and rollback tests away from real profiles and locks.
    mkdir -p "$scratch/test-root/.local/share/selah/runtime" "$scratch/test-root/.cache/torch/hub"
    ln -s "$runtime/venv" "$runtime/base" "$scratch/test-root/.local/share/selah/runtime/"
    ln -s "$HOME/.cache/torch/hub/checkpoints" "$scratch/test-root/.cache/torch/hub/checkpoints"
    HOME="$scratch/test-root" "$py" -EsBu tests/training.py
else
    node tests/studio.cjs
fi
echo "Selah tests passed."
