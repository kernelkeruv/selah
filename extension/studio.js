import { effectiveVoice } from "./ui.js";
import { ACTIONS, ALL, request, ruleFor, siteOf } from "./settings.js";
import { $, icon, caption, palette, populateVoices, rateInput, setRule, watchDevices } from "./ui.js";
import { record, imported, encode, decode, wav } from "./audio.js";
import { lines } from "./lines.js";

const sample = "Listen to the words as the light moves across the page.".split(" ");
let prefs,
  rules,
  tools,
  devices = [],
  lineIndex = 0,
  custom = false,
  busy = false,
  pendingMic = false;
let capture, recordingPort, keepAlive, take, audio, audioButton, clock, takeURL, polling, statusTimer;
const levels = [];
const hint = (text, error = false) => {
  $("recordHint").classList.toggle("error", error);
  $("recordHint").textContent = text;
};
const warn = (err) => {
  $("alert").hidden = !err;
  $("alert").textContent = err?.message || String(err || "");
  if (err) $("alert").scrollIntoView({ block: "nearest" });
};
function saved(message = "Settings saved") {
  clearTimeout(statusTimer);
  $("saveStatus").textContent = message;
  statusTimer = setTimeout(() => {
    $("saveStatus").textContent = "";
  }, 2300);
}
function confirmAction(title, text, action, danger = false) {
  const box = $("confirm");
  $("confirmTitle").textContent = title;
  $("confirmText").textContent = text;
  $("confirmAction").textContent = action;
  $("confirmAction").classList.toggle("danger", danger);
  box.returnValue = "no";
  return new Promise((resolve) => {
    box.onclose = () => resolve(box.returnValue === "yes");
    box.showModal();
  });
}
async function save(patch) {
  try {
    prefs = await request("prefs", { patch });
    if ("voice" in patch || "device" in patch) {
      stopAudio();
      voiceOptions();
    }
    saved();
  } catch (err) {
    warn(err);
  }
}
function selectPanel() {
  const current = ["settings", "guide"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "studio";
  if (current !== "studio" && capture) capture.stop();
  stopAudio();
  $("take").pause();
  for (const panel of document.querySelectorAll(".panel")) panel.hidden = panel.id !== current;
  for (const link of document.querySelectorAll("nav a")) {
    if (link.hash === "#" + current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (current === "settings" && prefs) renderSites();
  scrollTo(0, 0);
}

function stopAudio() {
  clearInterval(clock);
  if (audio) {
    audio.onended = audio.onerror = null;
    audio.pause();
    URL.revokeObjectURL(audio.src);
    audio = null;
  }
  if (audioButton) {
    if (audioButton.id === "preview") caption("preview", "audio", "Preview voice");
    else if (audioButton.id === "testVoice") caption("testVoice", "play", "Preview my voice");
    else audioButton.replaceChildren(icon("play"));
    audioButton = null;
  }
  $("sampleText").hidden = true;
  if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
}

async function preview(button, voice, clipId = null) {
  const same = audioButton === button;
  stopAudio();
  if (same || capture || pendingMic) return;
  $("take").pause();
  warn();
  audioButton = button;
  if (button.id) caption(button.id, "stop", "Stop preview");
  else button.replaceChildren(icon("stop"));
  try {
    const data = clipId
      ? await request("studio", { data: { op: "listen", key: clipId } })
      : voice === "device"
        ? {}
        : await request("preview", { voice });
    if (audioButton !== button) return;
    if (voice === "device") {
      const voices = speechSynthesis.getVoices().filter((v) => v.localService);
      const local = voices.find((v) => v.voiceURI === prefs.device) || voices[0];
      if (!local) throw Error("No local device voice found.");
      const utterance = new SpeechSynthesisUtterance(sample.join(" "));
      utterance.voice = local;
      utterance.rate = prefs.rate;
      utterance.volume = prefs.volume;
      utterance.onend = utterance.onerror = () => {
        if (audioButton === button) stopAudio();
      };
      speechSynthesis.speak(utterance);
      return;
    }
    const url = clipId
      ? wav(decode(data.pcm))
      : URL.createObjectURL(
          new Blob([decode(data.audio)], { type: data.mime === "audio/wav" ? "audio/wav" : "audio/mpeg" })
        );
    audio = new Audio(url);
    audio.volume = prefs.volume;
    if (!clipId) audio.playbackRate = prefs.rate;
    audio.onended = stopAudio;
    audio.onerror = () => {
      stopAudio();
      warn("This voice could not be played.");
    };
    if (!clipId) {
      const field = $("sampleText");
      field.hidden = false;
      field.replaceChildren();
      sample.forEach((token) => {
        const span = document.createElement("span");
        span.textContent = token;
        field.append(span, " ");
      });
      clock = setInterval(() => {
        if (!audio) return;
        const at = data.times.findLastIndex((t) => t <= audio.currentTime * 1000);
        for (const [i, span] of Array.from(field.children).entries()) {
          span.style.background = i === at ? prefs.colour : "";
          span.style.color = i === at ? $("sample").style.color : "";
        }
      }, 45);
    }
    await audio.play();
  } catch (error) {
    if (audioButton === button) {
      stopAudio();
      warn(error);
    }
  }
}

function voiceOptions() {
  populateVoices(tools, prefs, devices);
  $("voice").disabled = capture || pendingMic || (!tools.connected && !devices.length);
  const selected = effectiveVoice(tools, prefs, devices);
  $("deviceBox").hidden = selected !== "device";
  $("device").replaceChildren(
    new Option("Match the page language", ""),
    ...devices.map((v) => new Option(v.name + " · " + v.lang, v.id))
  );
  $("device").value = prefs.device;
  const ready = selected === "device" ? devices.length : tools[selected];
  $("voiceHint").textContent = ready
    ? {
        study: "The installed study voice is the default.",
        neutral: "A local English voice from the base model.",
        system: "Free local English speech with word tracking from eSpeak NG.",
        personal: "Your most recent active personal voice.",
        device: "An on-device voice. Word timing may be approximate."
      }[selected]
    : "This voice is unavailable. Choose an installed voice or check the setup.";
  $("preview").disabled = !ready || !!capture || pendingMic;
}
function promptText() {
  return (custom ? $("script").value : lines[lineIndex]).trim().replace(/\s+/g, " ");
}
function uniqueNext() {
  const taken = new Set((tools.clips || []).map((c) => c.text.toLowerCase()));
  const next = lines.findIndex((s) => !taken.has(s.toLowerCase()));
  if (next < 0) custom = true;
  else if (next >= 0) lineIndex = next;
}
function controls() {
  const live = !!capture;
  const locked = live || pendingMic || !!take || busy || tools?.running;
  const exists = tools?.clips?.some((c) => c.text.toLowerCase() === promptText().toLowerCase());
  for (const key of ["guideMode", "freeMode", "prevLine", "nextLine", "script"]) $(key).disabled = !!locked;
  $("lineCount").textContent =
    "Line " + (lineIndex + 1) + " of " + lines.length + (exists && !custom ? " · Saved" : "");
  $("line").textContent = lines[lineIndex];
  $("free").hidden = !custom;
  $("guided").hidden = custom;
  $("guideMode").setAttribute("aria-pressed", !custom);
  $("freeMode").setAttribute("aria-pressed", custom);
  $("consent").disabled = !!locked || !tools?.trainer;
  const enabled = tools?.trainer && $("consent").checked && !exists && promptText().split(" ").length >= 4;
  $("record").disabled = !live && (locked || !enabled);
  $("import").disabled = locked || !enabled;
  $("save").disabled = busy || !take;
  $("discard").disabled = busy;
  $("level").hidden = !live;
  $("recordingControls").hidden = !!take;
  $("review").hidden = !take;
  $("record").classList.toggle("recording", live);
  if (live) caption("record", "stop", "Stop recording");
  else caption("record", "circle", pendingMic ? "Opening microphone…" : "Start recording");
  $("duration").hidden = !!take;
  $("duration").textContent = "0:00 / 0:16";
  $("train").disabled = !!locked || !tools.trainer || !tools.ready || !tools.changed;
  $("restore").disabled = $("erase").disabled = $("useVoice").disabled = $("testVoice").disabled = !!locked;
  for (const button of $("takes").querySelectorAll("button")) button.disabled = !!locked;
  voiceOptions();
}
function meter(block, seconds) {
  const canvas = $("meter"),
    ctx = canvas.getContext("2d");
  levels.push(Math.min(1, Math.max(...block.map(Math.abs)) * 2.4));
  if (levels.length > 144) levels.shift();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  levels.forEach((level, i) => {
    const h = Math.max(4, level * 80);
    ctx.fillStyle = level > 0.98 ? "#97501c" : "#126254";
    ctx.fillRect((144 - levels.length + i) * 8, 46 - h / 2, 4, h);
  });
  $("duration").textContent = "0:" + String(Math.floor(seconds)).padStart(2, "0") + " / 0:16";
}
function discard() {
  $("take").pause();
  $("take").removeAttribute("src");
  if (takeURL) URL.revokeObjectURL(takeURL);
  takeURL = null;
  take = null;
}
function endSession() {
  clearInterval(keepAlive);
  recordingPort?.disconnect();
  recordingPort = null;
}
function quietReader() {
  return new Promise((resolve, reject) => {
    const port = (recordingPort = chrome.runtime.connect({ name: "selah-recording" }));
    keepAlive = setInterval(() => port.postMessage({ active: true }), 15000);
    port.onMessage.addListener((result) => {
      if (result.ready) resolve();
      else reject(Error(result.error || "Unable to pause the reader."));
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (recordingPort !== port) return;
      clearInterval(keepAlive);
      recordingPort = null;
      capture?.stop();
      reject(Error("The reader closed. Start a new take."));
    });
  });
}
function finishRecording(error, pcm) {
  endSession();
  pendingMic = false;
  capture = null;
  if (error) hint(error.message, true);
  else {
    take = pcm;
    takeURL = wav(pcm);
    $("take").src = takeURL;
    hint("Listen back, then save this take or discard it to start over.");
  }
  controls();
}
async function startRecording() {
  if (capture) {
    capture.stop();
    return;
  }
  if (pendingMic || !$("consent").checked || take || busy) return;
  stopAudio();
  pendingMic = true;
  controls();
  levels.length = 0;
  hint("Allow the microphone in Chrome, then read the line aloud.");
  try {
    await quietReader();
    const unit = await record(meter, finishRecording);
    if (!recordingPort || document.hidden || $("studio").hidden) {
      unit.cancel();
      finishRecording(Error("Return to the studio and start a new take."));
      return;
    }
    capture = unit;
    pendingMic = false;
    controls();
    hint("Recording now. Press Stop recording when you finish.");
  } catch (error) {
    finishRecording(error);
  }
}
async function importTake() {
  const file = $("upload").files[0];
  $("upload").value = "";
  if (!file || !$("consent").checked || busy || capture || take) return;
  stopAudio();
  busy = true;
  controls();
  try {
    const data = await imported(file);
    busy = false;
    finishRecording(null, data);
  } catch (error) {
    busy = false;
    finishRecording(error);
  }
}

function listing() {
  const list = $("takes");
  $("libraryCount").textContent = tools.count || 0;
  list.replaceChildren();
  for (const [i, clip] of (tools.clips || []).entries()) {
    const li = document.createElement("li");
    const label = document.createElement("b");
    label.textContent = String(i + 1).padStart(2, "0");
    const text = document.createElement("span");
    text.textContent = clip.text;
    const duration = document.createElement("small");
    duration.textContent = clip.duration + "s";
    const listen = document.createElement("button"),
      remove = document.createElement("button");
    listen.className = remove.className = "square";
    listen.title = "Play take " + (i + 1);
    remove.title = "Remove take " + (i + 1);
    listen.setAttribute("aria-label", listen.title);
    remove.setAttribute("aria-label", remove.title);
    listen.append(icon("play"));
    remove.append(icon("delete"));
    listen.onclick = () => preview(listen, null, clip.id);
    remove.onclick = async () => {
      if (
        await confirmAction(
          "Remove take " + (i + 1) + "?",
          "The clip will be deleted and left out of future training. Existing models stay in place.",
          "Remove",
          true
        )
      )
        await manage({ op: "remove", key: clip.id });
    };
    li.append(label, text, duration, listen, remove);
    list.append(li);
  }
}
function progress() {
  const { count = 0, minimum = 8, minSeconds = 25, seconds = 0, job = {}, running = false } = tools;
  $("missing").hidden = !!tools.connected;
  $("online").classList.toggle("on", !!tools.connected);
  $("online").title = tools.connected ? "Local companion connected" : "Companion offline";
  $("clipCount").textContent = count;
  $("clipGoal").textContent = count < minimum ? "of " + minimum + " lines" : "saved lines";
  $("seconds").textContent = Math.floor(seconds) + " seconds";
  $("bar").style.width = 100 * Math.min(1, count / minimum, seconds / minSeconds) + "%";
  $("goal").textContent = !tools.trainer
    ? "Training is optional. For personal voices, install the local tools listed in the Guide."
    : tools.ready
      ? tools.changed
        ? "Ready to train with all saved takes. More varied speech can help."
        : "This version includes all your saved lines. Record another to update it."
      : "Start with eight different lines and at least 25 seconds of speech. Add more takes over time.";
  $("train").hidden = running;
  $("cancel").hidden = !running;
  caption("train", "waves", tools.personal ? "Update my voice" : "Train my voice");
  $("personalActions").hidden = !tools.personal;
  $("useVoice").hidden = prefs.voice === "personal";
  $("restore").hidden = !tools.previous;
  $("erase").hidden = !tools.connected || (!tools.personal && !count);
  const labels = {
    starting: "Starting",
    checking: "Checking takes",
    training: "Training",
    exporting: "Preparing voice",
    testing: "Checking clarity",
    failed: "Couldn’t finish",
    interrupted: "Training interrupted",
    ready: "Voice ready",
    cancelled: "Cancelled",
    restored: "Previous version restored"
  };
  $("job").hidden = !labels[job.phase] && !running && !tools.current;
  $("job").classList.toggle("problem", ["interrupted", "failed"].includes(job.phase));
  $("phase").textContent = labels[job.phase] || (running ? "Working…" : "Voice ready");
  $("step").textContent = job.total ? job.step + " / " + job.total : "";
  $("jobBar").hidden = !running;
  if (job.total) {
    $("jobBar").max = job.total;
    $("jobBar").value = job.step;
  } else $("jobBar").removeAttribute("value");
  $("jobNote").textContent =
    job.message ||
    (running
      ? "You can close this tab. Keep the computer awake."
      : tools.current
        ? "Trained on " + tools.current.count + " lines. Preview before choosing this voice."
        : "");
}
function showTools(data) {
  tools = { ...data, connected: data.connected ?? true };
  clearTimeout(polling);
  progress();
  listing();
  controls();
  if (tools.running) polling = setTimeout(refresh, 1300);
}
async function refresh(sync = false) {
  try {
    const [latest, config] = await Promise.all([request("tools"), sync ? request("config") : null]);
    if (config) {
      const changed = prefs.voice !== config.prefs.voice || prefs.device !== config.prefs.device;
      if (changed) stopAudio();
      ({ prefs, rules } = config);
      bindSettings();
    }
    showTools(latest);
  } catch (error) {
    warn(error);
  }
}
async function manage(data) {
  if (busy) return;
  warn();
  stopAudio();
  busy = true;
  controls();
  try {
    const result = await request("studio", { data });
    if (data.op === "add") {
      discard();
      if (custom) $("script").value = "";
      hint("Take saved. Record another line when you’re ready.");
    }
    if (data.op === "erase") {
      $("consent").checked = false;
      custom = false;
      $("script").value = "";
      hint("Your recordings and personal voice have been removed.");
      prefs = (await request("config")).prefs;
    }
    showTools(result);
    if (["add", "remove", "erase"].includes(data.op)) uniqueNext();
  } catch (error) {
    if (data.op === "add") hint(error.message, true);
    else warn(error);
  } finally {
    busy = false;
    controls();
  }
}

function bindStudio() {
  $("retryCompanion").onclick = async () => {
    $("retryCompanion").disabled = true;
    $("connectionResult").textContent = "Checking…";
    try {
      await refresh(true);
      $("connectionResult").textContent = tools.connected
        ? ""
        : "Still offline. Check the browser and folder.";
      if (tools.connected) saved("Voice companion connected");
    } finally {
      $("retryCompanion").disabled = false;
    }
  };
  $("voice").onchange = async (e) => {
    await save({ voice: e.target.value });
    progress();
  };
  $("device").onchange = (e) => save({ device: e.target.value });
  $("preview").onclick = () => preview($("preview"), effectiveVoice(tools, prefs, devices));
  $("testVoice").onclick = () => preview($("testVoice"), "personal");
  $("useVoice").onclick = async () => {
    await save({ voice: "personal" });
    progress();
  };
  $("guideMode").onclick = () => {
    custom = false;
    controls();
  };
  $("freeMode").onclick = () => {
    custom = true;
    controls();
    $("script").focus();
  };
  $("script").oninput = controls;
  $("prevLine").onclick = () => {
    lineIndex = (lineIndex + lines.length - 1) % lines.length;
    controls();
  };
  $("nextLine").onclick = () => {
    lineIndex = (lineIndex + 1) % lines.length;
    controls();
  };
  $("consent").onchange = controls;
  $("record").onclick = startRecording;
  $("import").onclick = () => $("upload").click();
  $("upload").onchange = importTake;
  $("discard").onclick = () => {
    discard();
    controls();
    hint("Take discarded. You can record again.");
  };
  $("save").onclick = () =>
    manage({ op: "add", ownVoice: $("consent").checked, text: promptText(), pcm: encode(take) });
  $("train").onclick = () => manage({ op: "train" });
  $("cancel").onclick = () => manage({ op: "cancel" });
  $("restore").onclick = async () => {
    if (
      await confirmAction(
        "Restore previous voice?",
        "This switches your personal voice to the previous version. Both versions stay on this computer.",
        "Restore"
      )
    )
      await manage({ op: "rollback" });
  };
  $("erase").onclick = async () => {
    if (
      await confirmAction(
        "Erase your personal voice?",
        "This permanently deletes the recordings, transcripts and personal voice versions for this browser profile. The Study voice stays in place.",
        "Erase profile",
        true
      )
    )
      await manage({ op: "erase", confirm: true });
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && capture) capture.stop();
    else if (!document.hidden && !busy && !capture && !pendingMic && !take) void refresh(true);
  });
  window.addEventListener("pagehide", () => {
    capture?.cancel();
    endSession();
    stopAudio();
    discard();
  });
}

function renderSites() {
  const all = ruleFor(rules, ALL);
  for (const key of ACTIONS) $(key).checked = all[key];
  const list = $("siteList");
  list.replaceChildren();
  const names = { screen: "Screen reader", pages: "Page loads", click: "Word clicks", replies: "AI replies" };
  for (const [site, data] of Object.entries(rules)) {
    if (site === ALL) continue;
    const row = document.createElement("li");
    row.className = "siteItem";
    const text = document.createElement("span"),
      name = document.createElement("b"),
      desc = document.createElement("small");
    name.textContent = site === "file://" ? "Local files" : site;
    const enabled = ACTIONS.filter((k) => ruleFor(rules, site)[k]).map((k) => names[k]);
    desc.textContent =
      (enabled.join(" · ") || "Automatic reading off") + (data.selector ? " · " + data.selector : "");
    text.append(name, desc);
    const edit = document.createElement("button"),
      remove = document.createElement("button");
    edit.textContent = "Edit";
    edit.hidden = site === "file://";
    edit.onclick = () => {
      document.querySelector(".advanced").open = true;
      $("customURL").value = site;
      $("selector").value = data.selector || "";
      $("selector").focus();
    };
    remove.textContent = "Remove";
    remove.onclick = async () => {
      try {
        rules = await request("rule", { site, remove: true });
        renderSites();
        saved("Site setting removed");
      } catch (error) {
        warn(error);
      }
    };
    row.append(text, edit, remove);
    list.append(row);
  }
  if (!list.children.length) list.textContent = "No individual sites yet.";
}
function bindSettings() {
  rateInput(prefs, save);
  palette(prefs.colour, save);
  for (const key of ["follow", "captions", "skipCode"]) {
    $(key).checked = prefs[key];
    $(key).onchange = () => save({ [key]: $(key).checked });
  }
  $("volume").value = prefs.volume;
  $("volume").oninput = () => {
    $("levelText").textContent = Math.round(100 * $("volume").value) + "%";
  };
  $("volume").oninput();
  $("volume").onchange = (e) => save({ volume: Number(e.target.value) });
  for (const key of ACTIONS) {
    $(key).onchange = async (e) => {
      warn();
      try {
        rules = await setRule(ALL, { [key]: e.target.checked });
        saved();
      } catch (error) {
        warn(error);
      }
      renderSites();
    };
  }
  $("addSite").onclick = async () => {
    warn();
    const site = siteOf($("customURL").value.trim());
    if (!site || site === "file://") return warn("Enter a full address starting with https:// or http://.");
    const selector = $("selector").value.trim();
    if (selector) {
      try {
        document.createElement("div").querySelector(selector);
      } catch {
        return warn("Check the CSS selector syntax.");
      }
    }
    try {
      rules = await setRule(site, { replies: true, selector });
      $("selector").value = $("customURL").value = "";
      renderSites();
      saved("Replies enabled. Reload the chat page.");
    } catch (error) {
      warn(error);
    }
  };
  renderSites();
}

async function init() {
  $("version").textContent = chrome.runtime.getManifest().version;
  selectPanel();
  addEventListener("hashchange", selectPanel);
  const [config, capabilities] = await Promise.all([request("config"), request("tools")]);
  ({ prefs, rules } = config);
  tools = capabilities;
  uniqueNext();
  bindStudio();
  bindSettings();
  showTools(tools);
  watchDevices((voices) => {
    devices = voices;
    voiceOptions();
  });
  document.body.dataset.ready = "true";
}
init().catch(warn);
