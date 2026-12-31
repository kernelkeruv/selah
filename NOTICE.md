# Sources and acknowledgements

Selah is distributed under the [GNU General Public License version 3](LICENSE), SPDX identifier `GPL-3.0-only`. This covers Selah’s source, original interface artwork and example screenshots. The full project and source updates are available at [kernelkeruv/selah](https://github.com/kernelkeruv/selah).

The English pronunciation, word alignment and study-voice compatibility code grew out of Revelation Reader. Selah has its own extension ID, terminal command, installer and data directory. The project contains no study narrator model, personal voice, private recordings, book library or user profile.

## Software installed separately

- [eSpeak NG](https://github.com/espeak-ng/espeak-ng) supplies the default system speech engine. The terminal player uses [libmpv](https://github.com/mpv-player/mpv). Desktop focus uses [AT-SPI](https://gitlab.gnome.org/GNOME/at-spi2-core).
- Optional local neural speech uses [Piper](https://github.com/OHF-Voice/piper1-gpl), [ONNX Runtime](https://github.com/microsoft/onnxruntime) and the English Northern English Male medium voice. See the [voice model card](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_GB/northern_english_male/medium/MODEL_CARD) for its provenance and dataset terms.
- The optional trainer uses the [Piper checkpoint collection](https://huggingface.co/datasets/rhasspy/piper-checkpoints), [PyTorch](https://pytorch.org), the Wav2Vec2 ASR speech recognizer supplied through [torchaudio](https://github.com/pytorch/audio) and the packages pinned in `scripts/voice-tools.sh`. The installer verifies the downloaded voice, checkpoint, alignment source and speech recognizer against pinned SHA-256 digests.
- Development tests use [Playwright](https://playwright.dev), a separate test browser and generated examples.

Each external component and dataset has its own terms. Review the relevant model and dataset information before distributing a trained voice. Selah’s code license grants no rights to another person’s voice. Only record and train your own.
