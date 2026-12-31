# Contributing to Selah

Use synthetic webpages, text and audio to reproduce a problem. For bug reports, include the browser and OS, the voice type, the reading mode, the keys or controls used, and what you expected to hear. Remove identifying text, home directories and site addresses before sharing output. Keep voice models, takes, clipboard contents, transcripts and user profiles out of Git.

## Development

Selah runs directly from source. The extension uses plain JavaScript modules and isolated content scripts. The terminal command and native messaging bridge use Python. Use the [setup instructions](README.md#install-on-linux) for the runtime.

Testing needs Node.js 20 or newer, npm, Python 3.11 or newer, pexpect, GTK 3 with Python GObject, libmpv, eSpeak NG, AT-SPI, a D-Bus session launcher, Xvfb, libX11 and libXtst. Installing ReportLab and Poppler also exercises the PDF fixture.

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm test
```

Set `CHROME_FOR_TESTING` to the executable path for a different Chrome for Testing build. On Linux, run `CHROME_FOR_TESTING="$(command -v brave-browser)" node tests/layout.cjs` to check the installed Brave build with a temporary profile and home directory. Set `XVFB` if Xvfb is outside PATH. The permission tests start a private display and check the X server’s process identity. They never press keys on the user’s desktop.

| Command | Coverage |
| --- | --- |
| `bash tests/run.sh --cli` | Installs in a temporary home, exercises a real TTY, documents, timing, export and pipes |
| `bash tests/run.sh --system` | Adds the GTK accessibility fixture, offline guide and browser suites using eSpeak NG |
| `npm test` | Also checks installed neural voices and simulates microphone recording and import when available |
| `npm run test:train` | Requires the optional trainer. Fits synthetic examples, updates the model with another take, restores a version, cancels and rejects a mismatched transcript |
| `node tests/lifecycle.cjs --idle` | Waits for Chrome’s own idle timeout and checks same-word resume |
| `npm run package` | Builds and verifies the public archives and checksum file under `dist/` |

For interactive voice enrollment tests, use only synthetic fixtures created by `tests/fixtures.py`. Training can take a long time on a CPU. Tests run in disposable profiles and do not require a live account. To save screenshots of generated test pages, set `SELAH_ARTIFACTS` to a disposable directory outside the checkout.

Use Ruff for Python and Prettier for JavaScript, HTML and CSS.

```sh
ruff check cli engine scripts tests
ruff format --check cli engine scripts tests
npx prettier@3.7.4 --check 'extension/**/*.{js,css,html,json}' 'tests/*.cjs' 'docs/*.{css,js}' START-HERE.html
```

## Code map

- `extension/reader/` handles text ranges, review, paragraph boundaries, focus, reply detection, highlight painting and the player.
- `extension/background.js` handles tab ownership, site permissions, preferences and the native messaging boundary. `extension/player.js` runs in an offscreen document.
- `engine/` contains speech, timing, per-profile storage and optional training. `cli/` handles documents, pipes, AT-SPI, the player and recording.
- `scripts/install.py` writes user-local files. `scripts/package.py` uses an explicit file list. Update it when adding source files.

The canonical manifest is `extension/manifest.json`. When changing it, run `python3 scripts/package.py --sync-manifest` to regenerate the project-level manifest. Packaging checks that both have the same extension ID and permissions. The default browser suite tests **Load unpacked** at both folder levels.

Keep permission requests tied to user actions. Render untrusted content as text, exclude drafts from speech, preserve browser focus and support keyboard controls. Check the small player at high text sizes and test the system voice before proposing changes. Contributions are distributed under the [project license](LICENSE).
