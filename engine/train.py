"""Local, repeatable VITS adaptation on saved Selah takes only.

One bounded job per device. The parent passes a profile lock and device lock.
Only a checked ONNX export can replace the previous personal voice.
"""

import gc
import math
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
from difflib import SequenceMatcher
from pathlib import Path

from profiles import (
    ASR,
    ASR_SHA,
    BASE_SHA,
    ROOT,
    Notice,
    checked_file,
    index,
    profile_dir,
    verify,
    voices,
    write,
)
from profiles import SAMPLE_RATE as RATE

CHECKS = (
    "A clear voice can make a long story much easier to follow.",
    "After the rain, we opened the windows to let in the morning light.",
    "Your next message will appear here when the page is ready.",
)


def report(folder, phase, **values):
    write(folder / "job.json", {"phase": phase, **values})


def check_cancel(folder):
    if (folder / "cancel").exists():
        raise InterruptedError


def words(text):
    return " ".join(re.findall("[a-z]+", text.lower()))


class Recognizer:
    """Read only the verified local WAV2VEC2 weights. Never auto-download."""

    def __init__(self):
        import torch
        import torchaudio as ta

        bundle = ta.pipelines.WAV2VEC2_ASR_BASE_960H
        self.model = ta.models.wav2vec2_model(**bundle._params)
        state = torch.load(ASR, map_location="cpu", weights_only=True)
        # Fairseq includes BOS, PAD and EOS rows absent from the ASR alphabet.
        for key in ("aux.weight", "aux.bias"):
            state[key] = state[key][
                [i for i in range(len(state[key])) if i not in bundle._remove_aux_axis]
            ]
        self.model.load_state_dict(state)
        self.model.eval()
        self.rate = bundle.sample_rate
        self.labels = bundle.get_labels()

    def match(self, samples, text):
        import torch
        import torchaudio as ta

        with torch.inference_mode():
            waveform = ta.functional.resample(torch.from_numpy(samples), RATE, self.rate)
            sequence = self.model(waveform[None])[0][0].argmax(-1).unique_consecutive()
            heard = "".join(self.labels[int(n)] for n in sequence if int(n)).replace("|", " ")
        return round(SequenceMatcher(None, words(heard), words(text), autojunk=False).ratio(), 3)


def prepare(folder, rows, recognizer):
    import numpy as np
    import torch
    from piper_tts.phoneme_ids import phonemes_to_ids
    from piper_tts.phonemize_espeak import EspeakPhonemizer
    from piper_tts.train.vits.dataset import UtteranceTensors
    from piper_tts.train.vits.mel_processing import spectrogram_torch

    phonemizer = EspeakPhonemizer()
    ready = []
    for n, row in enumerate(rows, 1):
        check_cancel(folder)
        report(folder, "checking", step=n, total=len(rows))
        path = checked_file(folder, row["id"], ".pcm")
        verify(path, row["digest"])
        text = row["text"]
        signal = np.fromfile(path, dtype="<i2").astype("float32") / 32768
        phones = phonemizer.phonemize("en-gb-x-rp", text)
        ids = phonemes_to_ids([p for line in phones for p in line])
        if len(ids) < 10 or len(ids) * 256 >= len(signal) or recognizer.match(signal, text) < 0.59:
            raise Notice(
                f"Review take {n}. Its audio and transcript did not match closely enough. Replace it and try again."
            )
        audio = torch.from_numpy(signal)
        spec = spectrogram_torch(audio.unsqueeze(0), 1024, RATE, 256, 1024).squeeze(0)
        ready.append(UtteranceTensors(torch.tensor(ids, dtype=torch.long), spec, audio))
    return ready


def fit(folder, clips, work):
    import lightning as L
    import torch
    from piper_tts.train.vits.dataset import UtteranceCollate
    from piper_tts.train.vits.lightning import VitsModel
    from torch.utils.data import DataLoader

    gpu = torch.cuda.is_available()
    if gpu:
        free, total = torch.cuda.mem_get_info()
        if free < 3200 * 1024**2:
            raise Notice("Too little free GPU memory. Close other GPU jobs and try again.")
        torch.cuda.set_per_process_memory_fraction(min(0.62, free / total * 0.85))
        torch.set_float32_matmul_precision("high")
    # Each update sees the complete approved corpus. Starting over from the
    # neutral checkpoint avoids importing the study narrator or compounding
    # mistakes from earlier, smaller corpora.
    n = len(clips)
    batch = 4 if gpu and free >= 6 * 1024**3 else 2
    steps = max(280, min(900, 210 + n * 5))
    epochs = math.ceil(steps / math.ceil(n / batch))
    steps = epochs * math.ceil(n / batch)
    L.seed_everything(1307, workers=True)
    loader = DataLoader(
        clips, batch_size=batch, shuffle=True, num_workers=0, collate_fn=UtteranceCollate(False, 8192)
    )
    state = torch.load(ROOT / "base/train.ckpt", map_location="cpu", mmap=True, weights_only=True)
    model = VitsModel(
        batch_size=batch,
        use_mrd=True,
        mos_metric=None,
        learning_rate=5e-5,
        learning_rate_d=2e-5,
        lr_final_ratio=0.38,
    )
    model.load_state_dict(state["state_dict"], strict=True)
    del state
    # Keep language knowledge stable on small or narrowly focused sets.
    if n < 50:
        model.model_g.enc_p.requires_grad_(False)
        model.model_g.dp.requires_grad_(False)

    class Progress(L.Callback):
        def on_train_batch_end(self, trainer, module, outputs, batch, batch_idx):
            done = trainer.global_step // 2
            check_cancel(folder)
            if done == 1 or done % 5 == 0 or done == steps:
                for metric in ("loss_g", "loss_d", "train_mel_l1"):
                    if metric in trainer.callback_metrics and not math.isfinite(
                        float(trainer.callback_metrics[metric])
                    ):
                        raise Notice("Unstable training loss. Check your takes before training again.")
                report(folder, "training", step=done, total=steps, device="GPU" if gpu else "CPU")

    trainer = L.Trainer(
        default_root_dir=work,
        accelerator="gpu" if gpu else "cpu",
        devices=1,
        precision="bf16-mixed" if gpu and torch.cuda.is_bf16_supported() else "32-true",
        max_epochs=epochs,
        callbacks=[Progress()],
        enable_checkpointing=False,
        enable_model_summary=False,
        logger=False,
        enable_progress_bar=False,
        limit_val_batches=0,
    )
    trainer.fit(model, train_dataloaders=loader)
    trainer.save_checkpoint(work / "candidate.ckpt", weights_only=True)


def calibration(clips, rows):
    # Fit a gentle register and pace correction from the accepted takes.
    # This complements VITS fine-tuning when only a few lines are available.
    import numpy as np
    import parselmouth as pm

    medians, speeds = [], []
    for clip, row in zip(clips, rows, strict=True):
        x = clip.audio_norm.numpy()
        hz = pm.Sound(x, RATE).to_pitch(pitch_floor=65, pitch_ceiling=420).selected_array["frequency"]
        hz = hz[hz > 0]
        if len(hz) >= 25:
            medians.append(float(np.median(hz)))
        speeds.append(len(row["text"].split()) * 60 * RATE / len(x))
    return {
        "register": round(float(np.clip(np.median(medians), 75, 325)), 1) if len(medians) >= 4 else 0,
        "length": round(float(np.clip(167 / np.median(speeds), 0.88, 1.12)), 3),
    }


def validate(folder, path, recognizer, style):
    from speech import synthesize

    scores = []
    for n, text in enumerate(CHECKS, 1):
        check_cancel(folder)
        report(folder, "testing", step=n, total=len(CHECKS))
        tokens = text.split()
        signal, times = synthesize(tokens, path, style)
        score = recognizer.match(signal, text)
        speed = 60 * RATE * len(tokens) / max(len(signal), 1)
        if (
            score < 0.74
            or not 74 <= speed <= 245
            or times != sorted(times)
            or len(times) != len(tokens)
            or times[0] < 0
            or times[-1] >= 1000 * len(signal) / RATE
        ):
            raise Notice(
                "The new voice failed a clarity or timing check. Your previous voice is unchanged. Try more clear takes."
            )
        scores.append(score)
    return round(sum(scores) / len(scores), 3)


def train(folder):
    report(folder, "checking")
    check_cancel(folder)
    verify(ROOT / "base/train.ckpt", BASE_SHA)
    verify(ASR, ASR_SHA)
    import torch

    torch.set_num_threads(4)
    recognizer = Recognizer()
    rows = index(folder)
    clips = prepare(folder, rows, recognizer)
    check_cancel(folder)
    # Remove only temporary training directories from interrupted jobs.
    for old in folder.glob(".fit-*"):
        if old.is_dir() and not old.is_symlink():
            shutil.rmtree(old)
    with tempfile.TemporaryDirectory(dir=folder, prefix=".fit-") as temp:
        work = Path(temp)
        report(folder, "training")
        fit(folder, clips, work)
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        check_cancel(folder)
        report(folder, "exporting")
        path = work / "candidate.onnx"
        subprocess.run(
            [
                sys.executable,
                "-EsB",
                "-m",
                "piper_tts.train.export_onnx",
                "--checkpoint",
                work / "candidate.ckpt",
                "--output-file",
                path,
            ],
            check=True,
            timeout=240,
            stdin=subprocess.DEVNULL,
        )
        style = calibration(clips, rows)
        score = validate(folder, path, recognizer, style)
        check_cancel(folder)
        record = {
            "id": secrets.token_hex(16),
            "clips": [c["id"] for c in rows],
            "count": len(rows),
            "created": int(time.time()),
            "clarity": score,
            "style": style,
        }
        keep = [record, *voices(folder)[:1]]
        path.replace(checked_file(folder, record["id"], ".onnx"))
        write(folder / "models.json", keep)
        for item in folder.glob("*.onnx"):
            if item.stem not in {v["id"] for v in keep}:
                item.unlink(missing_ok=True)
    report(folder, "ready")


def main(folder):
    try:
        train(folder)
    except InterruptedError:
        report(folder, "cancelled", message="Training cancelled. Your saved lines are still here.")
    except Notice as exc:
        report(folder, "failed", message=str(exc))
    except Exception as exc:
        # Do not log transcripts, file paths or tensors. The exception class
        # and stage are sufficient to find a missing dependency.
        from profiles import read

        stage = read(folder / "job.json", {}).get("phase", "setup")
        report(
            folder,
            "failed",
            message=f"Training stopped during {stage} ({type(exc).__name__}). The previous voice is unchanged.",
        )
        return 1
    return 0


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main(profile_dir(sys.argv[1])))
