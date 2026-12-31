#!/usr/bin/env bash
# Optional neural voices. The basic Selah reader needs no downloads.
# An existing study runtime is read-only and remains independent.
set -euo pipefail
umask 077
mode=${1:---check}
rr="$HOME/.local/share/revelation-reader/narration"
root="$HOME/.local/share/selah/runtime"
case "$mode" in
    --check)
        if [[ ! -x "$root/venv/bin/python" && -x "$rr/venv/bin/python" ]]; then root="$rr"; fi ;;
    --english|--cpu|--cuda)
        if [[ -L "$root" ]]; then echo "Use a private runtime directory." >&2; exit 1; fi
        command -v uv >/dev/null
        command -v curl >/dev/null
        mkdir -p "$root/base"
        if [[ ! -x "$root/venv/bin/python" ]]; then uv venv --no-project --python 3.13 "$root/venv"; fi
        packages=(piper-tts==1.9.3 onnx==1.24.0 onnxruntime==1.32.0 soundfile==0.14.0
            scipy==1.18.1 praat-parselmouth==0.4.7)
        if [[ "$mode" == --english ]]; then
            uv pip install --python "$root/venv/bin/python" "${packages[@]}"
        else
            command -v gcc >/dev/null
            backend=cpu
            if [[ "$mode" == --cuda ]]; then backend=cu128; fi
            uv pip install --python "$root/venv/bin/python" --torch-backend "$backend" "${packages[@]}" \
                torch==2.11.0 torchaudio==2.11.0 lightning==2.6.5 librosa==0.11.0 \
                pysilero-vad==3.4.1 cython==3.3.2 tensorboardX==2.6.5 \
                'jsonargparse[signatures]==4.55.0' wheel==0.48.0 setuptools==81.0.0
        fi ;;
    *) echo "Use --check, --english, --cpu or --cuda." >&2; exit 2 ;;
esac
python="$root/venv/bin/python"
base="$root/base"
align="$root/venv/lib/python3.13/site-packages/piper_tts/train/vits/monotonic_align"
if [[ ! -x "$python" ]]; then echo "No local runtime. See README.md." >&2; exit 1; fi
voice_verify_file() {
    printf '%s  %s\n' "$2" "$1" | sha256sum --check --status
}
voice_model() {
    local file=$1 digest=$2 url=$3 partial
    if [[ -e "$file" ]]; then
        voice_verify_file "$file" "$digest" || { echo "Unexpected checksum for $file" >&2; exit 1; }
        return
    fi
    if [[ "$mode" == --check ]]; then echo "Missing $file" >&2; exit 1; fi
    mkdir -p "$(dirname "$file")"
    partial=$(mktemp "$file.XXXXXXXX")
    if curl -q --proto '=https' --proto-redir '=https' --fail --location --retry 3 -o "$partial" "$url" &&
       voice_verify_file "$partial" "$digest"; then
        mv -n "$partial" "$file"
        voice_verify_file "$file" "$digest"
    else
        rm -f -- "$partial"
        echo "Download or integrity check failed for $file" >&2
        exit 1
    fi
}

path=en/en_GB/northern_english_male/medium
model=https://huggingface.co/rhasspy/piper-voices/resolve/b35e8d70c72a6e090b48d2886a80bce91d8a9593/$path/en_GB-northern_english_male-medium
voice_model "$base/voice.onnx" 41199d55776c142c151e018cf77bea80ca5f01b7b834f81cd781df5b751bf2fb "$model.onnx"
voice_model "$base/voice.onnx.json" 0159d481609238e47e31114496d004b86d7b49d1f95a81adfb6e5ff758d99013 "$model.onnx.json"
if [[ "$mode" == --english || ( "$mode" == --check && ! -e "$base/train.ckpt" ) ]]; then
    "$python" -EsB -c 'import piper_tts, onnx, onnxruntime, soundfile, scipy, parselmouth'
    echo "Verified neural narrator. Training remains optional."
    exit 0
fi
# Piper 1.9.3 ships the trainer but its wheel lacks the alignment extension.
voice_model "$align/core.pyx" 79c45161d0e9cba9a1c97b644260885f79eac5d0e982e427c7157a9b1e2e1673 \
    https://raw.githubusercontent.com/OHF-Voice/piper1-gpl/v1.9.3/src/piper_tts/train/vits/monotonic_align/core.pyx
if [[ "$mode" != --check ]] && ! compgen -G "$align/monotonic_align/core*.so" >/dev/null; then
    (
        cd "$align"
        "$python" -EsB setup.py build_ext
        mkdir -p monotonic_align
        cp "$(find build -name 'core*.so' -print -quit)" monotonic_align/
    )
fi
voice_model "$base/train.ckpt" fdb0654d663cde949cf231a0d8cb6f1c1dc467b81995df68b2409f6a924047b6 \
    "https://huggingface.co/datasets/rhasspy/piper-checkpoints/resolve/b18a8fea65d1e6b6519648456cabeff5d76ab8de/$path/epoch%3D2999-step%3D384000.ckpt"
test -x "$python"
export OMP_NUM_THREADS=2 MKL_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1
checkpoints="$HOME/.cache/torch/hub/checkpoints"
asr=wav2vec2_fairseq_base_ls960_asr_ls960.pth
voice_model "$checkpoints/$asr" 488fd4f16de84438ffc945334278c1b9fb9b7159a806c1080b16111a958c945d \
    "https://download.pytorch.org/torchaudio/models/$asr"
"$python" -EsB - <<'PY'
import torch, torchaudio, lightning, onnx, onnxruntime, soundfile, parselmouth
from piper_tts.train.vits.lightning import VitsModel
from piper_tts.train.vits.monotonic_align import maximum_path
print("Verified local speech and training dependencies.", "GPU available." if torch.cuda.is_available() else "CPU mode.")
PY
if [[ -f "$root/active.onnx" ]]; then
    echo "Installed study voice found."
else
    echo "The local English narrator is available. This setup does not include a study model."
fi
