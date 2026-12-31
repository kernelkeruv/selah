# Selah

**A free, open-source screen reader for Chromium browsers and the Linux terminal.** Listen to an article, follow keyboard focus or hear new AI replies as they appear. The spoken word lights up in your chosen colour. You can hide the player and keep listening.

[Download the full project](https://github.com/kernelkeruv/selah/releases/latest) · [Install on Linux](#install-on-linux) · [Browser controls](#read-a-web-page) · [Terminal](#use-the-terminal) · [Personal voice](#train-your-own-voice) · [GPLv3](LICENSE)

![Selah reading an article about a garden. The word Listening is highlighted in the original page and in a separate, resizable reading pane.](docs/screens/reflow.png)

Selah works without an account, API key or subscription. The base Linux installation uses eSpeak NG. If you already have a compatible Study voice, Selah uses it by default. You can add a neural narrator or train a separate personal voice. Your recordings and voice models stay on your computer.

## Install on Linux

Use the full ZIP from [Releases](https://github.com/kernelkeruv/selah/releases/latest). Extract it, keep the folder in a stable place and open **START-HERE.html**. It gives you the exact installer command and **Load unpacked** path for that folder.

For a Git checkout, these commands work from any terminal directory on Fedora. The installer runs as your usual user. The first line installs system packages if you need them.

```sh
sudo dnf install git python3 espeak-ng mpv-libs python3-gobject at-spi2-core
git clone https://github.com/kernelkeruv/selah.git "$HOME/dev/selah"
python3 "$HOME/dev/selah/scripts/install.py"
"$HOME/.local/bin/selah" --check
"$HOME/.local/bin/selah" --demo
```

Use Python 3.11 or newer at `/usr/bin/python3`, `libespeak-ng.so.1` and `libmpv.so.2`. Add `~/.local/bin` to your PATH if needed. For a terminal-only setup, pass `--browser none` to the installer. You can also run `./selah --demo` from a checkout without installing anything in your home directory.

### Load in Chrome, Brave or Chromium

1. Open `chrome://extensions` or `brave://extensions`. Enable **Developer mode** and choose **Load unpacked**.
2. Select the **extension** folder. Run `selah --extension` to print its exact path. With the commands above, it is `~/dev/selah/extension`. Starting with 1.0.1, you can also select the project folder `~/dev/selah`. Both load the same reader. Choose one.
3. Pin the Selah book icon. Open a normal website, select a few words and click **Read selection**. Try **Read page** with no selection.

Selah uses Manifest V3 and requires Chromium 128 or newer. The installer detects existing Linux Chrome, Brave and Chromium config directories. If you installed your browser later, run the installer again. To choose a single browser, add `--browser google-chrome`, `--browser BraveSoftware/Brave-Browser` or `--browser chromium`. Use the same command with `--check` to verify the local files and registration.

**If you see “Manifest file is missing or unreadable”**, extract the ZIP first. Select the folder that directly contains `manifest.json`. With older releases, open the `extension` subfolder. In the Linux folder picker, press `Ctrl+L`, paste the absolute path from `selah --extension`, and press Enter.

**Browser only** — Extract the smaller extension ZIP and select the folder containing `manifest.json`. It uses available on-device browser voices if the Linux companion is absent. Some browsers have no local voices. Device timing may be approximate. Personal training needs the Linux companion.

## Read a web page

| Page | Review | Player |
| --- | --- | --- |
| ![Choose the content, see a time estimate and set paragraph pauses](docs/screens/page.png) | ![Uncheck a passage or click its text to start there](docs/screens/review.png) | ![Resize, choose fonts and position, switch views or hide the player](docs/screens/player.png) |

- **Main text** looks for the article or main reading area. It skips menus, sidebars, footers and common promotional widgets. **Full page** includes surrounding text. **Headings only** gives a quick outline. Some sites need manual selection.
- **Page → Review** shows the reading order. Uncheck a block to skip it, select its text to start there or choose **Read checked text**. Reloading the document clears these exclusions. Filters change the next page reading. Selecting a passage explicitly takes priority.
- **Pick one paragraph** reads a single block and stops. **Pick a word** begins there and continues. Switch headings, lists, tables, link text, figures and code on or off. Figures use visible captions. Adjust the extra pause between blocks from zero to two seconds.
- **Player** switches between [Mini](docs/screens/mini.png), [Standard](docs/screens/bar.png), [Reading view](docs/screens/reflow.png) and **Hide**. Drag the right edge or use the width slider. Choose the top or bottom, opacity, typeface, text size, captions and current-paragraph tint. Hidden playback keeps the highlights and toolbar controls.
- **Read** sets speed, voice, word colour and automatic scrolling. Site switches control focus announcements, click-to-read, reading on page load and new AI replies. All four start off. **Settings** also has volume, global defaults and site overrides.

### Keyboard

| Keys | Action |
| --- | --- |
| `Alt+Shift+V` | Read the selection or page |
| `Alt+Shift+S` / `Alt+Shift+Q` | Pause or resume / stop |
| `Alt+Shift+F` | Announce the current control |
| `Alt+Shift+Z` | Hide or show the player on the reading page |
| `[` / `]` | Previous / next paragraph or other reading block |
| Space / Escape | Pause or resume / stop when the page has focus |

Use the toolbar’s **Browse** button, or `Alt+Shift+M` with focus speech enabled. Jump by heading (**H**), paragraph (**P**), link (**K**), button (**B**), field (**F**), landmark (**R**), graphic (**G**) or table (**T**). Hold Shift to reverse. Period repeats the item, `?` reads the keys and Escape exits. Tab out of a form field before using letter shortcuts. Browser-wide bindings can be adjusted at `chrome://extensions/shortcuts`.

### Listen for AI replies

On a chat site, turn on **Speak new AI replies** and allow access. Reload the tab if it was already open. New assistant text starts speaking in complete sentences or after a short pause. **Stop** also silences the remainder of that reply. **Read latest reply** plays the most recent existing answer manually.

Selah reads rendered assistant messages. It includes detection for ChatGPT-style message roles and several common chat layouts. It does not call a chat API. Sites can change their markup. If detection misses, select the reply or configure a CSS selector under **Settings → Individual sites → Set up a different chat site**. A custom selector should match exactly one answer at a time and exclude user messages.

## Use the terminal

```sh
selah
selah --demo
selah --screen
selah --selection
selah --clipboard
selah notes.md
selah --speed 1.25 --color mint --file chapter.epub
printf 'Follow these words.\n' | selah
printf '%s\n' '{"role":"assistant","content":"The answer is ready."}' | selah --json
selah --output narration.wav --file notes.txt
```

In the interactive prompt, type `/help` or `/demo`. During playback use **Space** to pause, **← / →** for a word, **[ / ]** for a phrase, **R** to replay the phrase, **+ / −** for speed, **C** for colour, and **Q** or Escape to stop. Click a word in a mouse-capable terminal to jump. The player keeps the last 12 phrases in memory. Use `--quiet` for speech only or `--no-color` for monochrome. `--mute` runs the playback clock silently.

- **Desktop focus** — `selah --screen` follows AT-SPI focus events in compatible Linux apps. Use Space to pause, R to repeat and Q to quit in the Selah terminal. `selah --focus` announces one control. A desktop accessibility bus and PyGObject are required. The program uses exposed names, roles and states. It does not take screenshots, log keystrokes or inspect terminal scrollback.
- **Documents** — UTF-8 text, Markdown, HTML, plain-text PDFs, EPUB and DOCX. Use `--code` to include code blocks. Scans need OCR first. PDF text needs `pdftotext`. Wayland selection needs `wl-paste` and X11 uses `xclip`. On Fedora these are in `poppler-utils`, `wl-clipboard` and `xclip`.
- **Pipes** — Text can play before the producer exits. `--json` recognizes assistant text in JSON lines and SSE, including chat completion chunks, output-text deltas and completed agent messages. It skips unrecognized event types, tool events and explicit user messages. Only pipe a source you intend to hear.
- **Export** — `--output` writes a new mono PCM WAV using the voice’s original speed. It refuses to replace an existing file. For sensitive text, use the interactive prompt or a pipe. Shell arguments may appear in process listings or history.

## Train your own voice

Optional. Use `selah --voices` and `selah --check` first. If the installed tools are ready, go straight to **Voice studio** or `selah --studio`. The standard voice keeps working without training.

Run **one** setup option from the project root. These scripts require Bash, curl, uv and, for training, GCC. The installer creates a separate Python 3.13 environment. Training downloads several GB of dependencies and base weights. Use `--cuda` only with a compatible NVIDIA setup. See [sources and model information](NOTICE.md).

```sh
bash scripts/voice-tools.sh --english   # Neural narration only
bash scripts/voice-tools.sh --cpu       # Narration and local CPU training
bash scripts/voice-tools.sh --cuda      # Narration and local GPU training
```

1. In **Voice studio**, confirm you are recording your own voice. Record or import at least **eight different English lines** totalling **25 seconds** or more. Use clear clips of 1.5–16 seconds with exact transcripts. Review each take before saving.
2. Select **Train my voice**. Training checks each recording against its transcript, fits a separate model from the neutral checkpoint and tests it. A short dataset is a starting point. Listen before choosing **Use my voice**.
3. Add more approved takes and train again when ready. Each update uses the full saved set. The previous version is available for rollback. Web pages, AI replies and playback never become training examples.

The terminal has its own profile. Use `selah --studio`, `selah --training-status` and `selah --voice personal --demo`. Microphone capture uses `parec` and WAV conversion may use SoX. If you have several compatible browser voices, use the specific local name listed by `selah --voices`.

## Privacy and limits

- Manual access uses the active tab. Persistent site permissions are requested when you enable automatic features. Local files need the browser’s **Allow access to file URLs** setting. Internal browser pages, the extension store, built-in PDF views, closed components, inaccessible frames and text drawn in images or canvases may be unavailable.
- Selah reads exposed text and controls. Desktop support focuses on keyboard focus announcements. It has no OCR, braille driver, virtual desktop cursor or secure sign-in screen integration. The local companion voices are English. Site structure, language and accessibility labels affect results.
- The extension keeps preferences, a random profile identifier and site rules in local browser storage. It stores transient playback state for recovery. The local bridge uses native messaging and opens no listening port. Selah does not send page text, recordings or speech to a hosted service.
- `~/.local/share/selah/profiles/` contains saved takes, transcripts and personal models. They are private to your system account and are not encrypted by Selah. Use the studio’s erase control before uninstalling if you want to remove a profile. Removing an extension does not erase its local files.
- Compatibility with an existing Revelation Reader installation is optional. Selah can use its installed study narrator and speech runtime read-only. The terminal can also list a compatible personal voice from an older browser installation. The project and downloads include no personal models or recordings.

## Update or remove

To update, pull the checkout or replace the extracted project, rerun the installer, reload the unpacked extension and refresh open tabs. `selah --where` prints the local paths. `selah --guide` opens the offline guide.

Remove the extension in your browser. Run `python3 scripts/install.py --remove` from the project root to remove detected browser registrations. To remove the terminal command and installed program, remove `~/.local/bin/selah` and `~/.local/lib/selah` after checking the paths. Optional runtime files and personal data stay separately under `~/.local/share/selah`.

[Contributing and tests](CONTRIBUTING.md) · [Component credits](NOTICE.md) · [GNU GPL version 3](LICENSE)
