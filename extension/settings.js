export const DEFAULTS = {
  voice: "study",
  device: "",
  colour: "#f7dda0",
  rate: 1,
  volume: 0.9,
  follow: true,
  captions: true,
  skipCode: true,
  scope: "main",
  headings: true,
  lists: true,
  tables: true,
  links: true,
  figures: true,
  skipClutter: true,
  paragraphPause: 260,
  shade: true,
  player: "bar",
  playerWidth: 600,
  textSize: 19,
  font: "serif",
  placement: "bottom",
  opacity: 100
};
export const COLOURS = {
  "#f7dda0": "Honey",
  "#98e2bf": "Mint",
  "#7bc6ff": "Blue",
  "#ffa3bc": "Rose",
  "#c7afff": "Lavender",
  "#174e53": "Deep teal"
};
export const ACTIONS = ["screen", "click", "pages", "replies"];
export const ALL = "*";
export const ALL_PATTERNS = ["https://*/*", "http://*/*"];
// Both the project and extension/ are valid unpacked roots. The scripting
// API takes paths relative to the selected manifest, unlike module imports.
export const SCRIPTS = [
  "reader/text.js",
  "reader/outline.js",
  "reader/replies.js",
  "reader/view.js",
  "reader/dock.js",
  "reader/screen.js",
  "reader/read.js"
].map((file) => new URL(file, import.meta.url).pathname.slice(1));

export function siteOf(address) {
  try {
    const url = new URL(address);
    if (url.protocol === "file:") return "file://";
    if (!["https:", "http:"].includes(url.protocol)) return "";
    if (
      url.hostname === "chromewebstore.google.com" ||
      (url.hostname === "chrome.google.com" && url.pathname.startsWith("/webstore"))
    )
      return "";
    return url.origin;
  } catch {
    return "";
  }
}

export function patterns(site) {
  if (site === ALL) return ALL_PATTERNS;
  if (site === "file://") return ["file:///*"];
  if (!site || siteOf(site) !== site) return [];
  const url = new URL(site);
  return [url.protocol + "//" + url.hostname + "/*"];
}

export function ruleFor(rules, site) {
  const base = site !== "file://" && site !== ALL && site ? rules[ALL] : null;
  return {
    screen: false,
    click: false,
    pages: false,
    replies: false,
    selector: "",
    ...base,
    ...rules[site]
  };
}

export function active(rule) {
  return ACTIONS.some((key) => rule[key] === true);
}

export function cleanPrefs(data) {
  const prefs = { ...DEFAULTS };
  if (!data || typeof data !== "object") return prefs;
  for (const key in prefs) {
    if (typeof data[key] !== typeof prefs[key]) continue;
    prefs[key] = data[key];
  }
  prefs.rate = Math.min(2.5, Math.max(0.5, prefs.rate));
  prefs.volume = Math.min(1, Math.max(0, prefs.volume));
  if (!/^#[\da-f]{6}$/i.test(prefs.colour)) prefs.colour = DEFAULTS.colour;
  if (!["study", "personal", "device", "system", "neutral"].includes(prefs.voice)) prefs.voice = "study";
  prefs.device = prefs.device.slice(0, 200);
  for (const [key, choices] of Object.entries({
    scope: ["main", "full", "headings"],
    player: ["bar", "compact", "reader", "hidden"],
    placement: ["bottom", "top"],
    font: ["serif", "sans", "mono"]
  }))
    if (!choices.includes(prefs[key])) prefs[key] = DEFAULTS[key];
  for (const [key, [min, max]] of Object.entries({
    paragraphPause: [0, 2000],
    playerWidth: [320, 1080],
    textSize: [13, 36],
    opacity: [45, 100]
  })) {
    prefs[key] = Number.isFinite(prefs[key])
      ? Math.round(Math.max(min, Math.min(max, prefs[key])))
      : DEFAULTS[key];
  }
  return prefs;
}

export async function request(type, fields = {}) {
  const reply = await chrome.runtime.sendMessage({ to: "worker", type, ...fields });
  if (!reply?.ok) throw new Error(reply?.error || "Reopen Selah and try again.");
  return reply.value;
}

export const voiceLabel = (id) =>
  ({
    study: "Study voice",
    personal: "My voice",
    neutral: "English narrator",
    system: "System · eSpeak NG",
    device: "Device voice"
  })[id] || "Voice";
