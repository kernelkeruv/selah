import { COLOURS, voiceLabel, request, patterns } from "./settings.js";
export const $ = (id) => document.getElementById(id);
const glyphs = {
  hide: "M2 2l20 20M6 6Q3 8 1 12Q6 20 14 18M10 5Q18 4 23 12L19 16M10 10a3 3 0 004 4",
  mic: "M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6",
  reply: "M5 4h14q2 0 2 2v10q0 2-2 2h-8l-6 4v-4q-2 0-2-2V6q0-2 2-2zM7 9h10M7 13h6",
  pointer: "M5 3 20 13l-7 1 3 6-3 1.5-3-6L5 20Z",
  speed: "M3 18a10 10 0 1 1 18 0M12 15l5-6M6 12H5m14 0h-1M8 8l-1-1m5 0V5M12 16a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  follow: "M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M6 12h12m-6-3v6",
  page: "M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h6",
  play: "M7 4v16l13-8Z",
  pause: "M6 5h4v14H6zm8 0h4v14h-4z",
  stop: "M5 5h14v14H5z",
  previous: "M5 5v14M19 5 8 12l11 7Z",
  next: "M19 5v14M5 5l11 7-11 7Z",
  check: "M5 12l5 5 9-10",
  settings:
    "M4 6h6m4 0h6M4 12h1m4 0h11M4 18h10m4 0h2M12 4a2 2 0 1 0 .01 0M7 10a2 2 0 1 0 .01 0M16 16a2 2 0 1 0 .01 0",
  audio: "M3 10h4l5-5v14l-5-5H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
  shield: "M12 2 4 5v7q0 6 8 10 8-4 8-10V5ZM8 12l3 3 5-6",
  undo: "M3 10h7M3 10V3M3 10a9 9 0 1 1 1 8",
  delete: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  close: "m6 6 12 12M6 18 18 6",
  plus: "M5 12h14M12 5v14",
  arrow: "M4 12h16M14 6l6 6-6 6",
  left: "M20 12H4M10 6l-6 6 6 6",
  book: "M12 7C9 5 6 4 2 5v14c4-1 7 0 10 2 3-2 6-3 10-2V5c-4-1-7 0-10 2v14",
  waves: "M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4",
  upload: "M12 3v12M6 9l6-6 6 6M3 15v5h18v-5",
  download: "M12 3v12M6 9l6 6 6-6M3 15v5h18v-5",
  circle: "M12 4a8 8 0 1 1-.01 0z"
};
export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "glyph");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", glyphs[name]);
  if (["play", "pause", "stop", "circle"].includes(name)) p.setAttribute("fill", "currentColor");
  svg.append(p);
  return svg;
}
export function caption(id, name, text) {
  $(id).replaceChildren(icon(name), document.createTextNode(text));
}
for (const el of document.querySelectorAll("[data-icon]")) {
  el.prepend(icon(el.dataset.icon));
  if (!el.textContent.trim() && el.title) el.setAttribute("aria-label", el.title);
}
function ink(colour) {
  const [r, g, b] = colour
    .slice(1)
    .match(/../g)
    .map((hex) => parseInt(hex, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#061511" : "#fff";
}
export function palette(colour, save) {
  const label = document.createElement("label");
  label.className = "pickColour";
  label.title = "Custom colour";
  const input = document.createElement("input");
  input.type = "color";
  input.setAttribute("aria-label", "Custom colour");
  label.append(input);
  function choose(value, keep) {
    for (const b of $("palette").querySelectorAll("button"))
      b.setAttribute("aria-pressed", b.dataset.colour === value);
    label.classList.toggle("on", !(value in COLOURS));
    input.value = value;
    $("sample").style.background = value;
    $("sample").style.color = ink(value);
    if (keep) save({ colour: value });
  }
  $("palette").replaceChildren();
  for (const [value, name] of Object.entries(COLOURS)) {
    const b = document.createElement("button");
    b.title = name;
    b.setAttribute("aria-label", name);
    b.dataset.colour = value;
    b.style.backgroundColor = value;
    const glyph = icon("check");
    glyph.style.color = ink(value);
    b.append(glyph);
    b.onclick = () => choose(value, true);
    $("palette").append(b);
  }
  $("palette").append(label);
  input.oninput = () => choose(input.value, false);
  input.onchange = () => choose(input.value, true);
  choose(colour, false);
}

// The popup and studio can enumerate their own local voices. Neither
// depends on a playback document, which Chrome expires after silence.
export function watchDevices(update) {
  const refresh = () =>
    update(
      speechSynthesis
        .getVoices()
        .filter((voice) => voice.localService === true)
        .map((voice) => ({ name: voice.name, lang: voice.lang, id: voice.voiceURI }))
    );
  speechSynthesis.addEventListener("voiceschanged", refresh);
  refresh();
}

chrome.commands
  .getAll()
  .then((commands) => {
    for (const el of document.querySelectorAll("[data-shortcut]")) {
      const binding = commands.find((command) => command.name === el.dataset.shortcut)?.shortcut;
      if (!binding) {
        el.textContent = "Unassigned";
        continue;
      }
      el.replaceChildren();
      for (const part of binding.split("+")) {
        const key = document.createElement("kbd");
        key.textContent = part;
        if (el.childElementCount) el.append(" ");
        el.append(key);
      }
    }
  })
  .catch(() => {});

export function effectiveVoice(tools, prefs, devices = []) {
  if (prefs.voice === "study" && !tools.study) {
    if (tools.neutral) return "neutral";
    if (tools.system) return "system";
    if (devices.length) return "device";
  }
  return prefs.voice;
}
export function populateVoices(tools, prefs, devices = []) {
  const voice = $("voice");
  voice.replaceChildren();
  for (const id of ["study", "personal", "neutral", "system", "device"]) {
    const available = id === "device" ? !!devices.length : !!tools[id];
    let name = voiceLabel(id);
    if (!available) name += id === "personal" ? " · Train first" : " · Unavailable";
    const item = new Option(name, id);
    item.disabled = !available;
    voice.add(item);
  }
  voice.value = effectiveVoice(tools, prefs, devices);
}

export async function setRule(site, patch) {
  // Request access directly inside the trusted switch gesture.
  if (Object.entries(patch).some(([, value]) => value === true)) {
    const allowed = await chrome.permissions.request({ origins: patterns(site) });
    if (!allowed) throw new Error("Site access was declined. Manual reading is still available.");
  }
  return request("rule", { site, patch });
}

export function rateInput(prefs, save) {
  const update = (val) => {
    $("rate").value = val;
    $("speed").textContent = Number(val) + "×";
    $("rate").setAttribute("aria-valuetext", Number(val) + " times normal");
  };
  update(prefs.rate);
  $("rate").oninput = (e) => update(e.target.value);
  $("rate").onchange = (e) => save({ rate: Number(e.target.value) });
  $("reset").onclick = () => {
    update(1);
    save({ rate: 1 });
  };
}
