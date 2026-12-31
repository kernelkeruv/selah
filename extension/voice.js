/* Only the service worker owns the native bridge. Web frames never receive
   model files, profiles, recordings or synthesized audio. */
const HOST = "org.selah.reader";
const waiting = new Map();
let serial = 0;
let port;
let idle;
let profilePromise;
let offscreenPromise;

function profile() {
  return (profilePromise ||= (async () => {
    const stored = await chrome.storage.local.get("profile");
    if (stored.profile) return stored.profile;
    const id = crypto.randomUUID().replaceAll("-", "");
    await chrome.storage.local.set({ profile: id });
    return id;
  })());
}

function release() {
  clearTimeout(idle);
  if (!waiting.size) idle = setTimeout(() => disconnect(), 24000);
}

function disconnect(error = "The local voice service is unavailable. Check the companion installation.") {
  const old = port;
  port = null;
  clearTimeout(idle);
  old?.disconnect();
  for (const job of waiting.values()) {
    clearTimeout(job.timer);
    job.reject(new Error(error));
  }
  waiting.clear();
}

export async function native(fields) {
  const account = await profile();
  clearTimeout(idle);
  if (!port) {
    const current = (port = chrome.runtime.connectNative(HOST));
    current.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port === current) disconnect("Cannot reach the local voice companion. Check the setup in Selah.");
    });
    current.onMessage.addListener(({ id, data, error }) => {
      if (port !== current) return;
      const job = waiting.get(id);
      if (!job) return;
      waiting.delete(id);
      clearTimeout(job.timer);
      if (error) job.reject(new Error(error));
      else job.resolve(data);
      release();
    });
  }
  if (waiting.size >= 8) throw new Error("The local voice is busy. Try again in a moment.");
  const id = ++serial;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => disconnect("The local voice took too long to respond."), 40000);
    waiting.set(id, { resolve, reject, timer });
    try {
      port.postMessage({ ...fields, profile: account, id });
    } catch {
      disconnect();
    }
  });
}

const playerURL = new URL("player.html", import.meta.url).href;
async function ensurePlayer() {
  if (offscreenPromise) return offscreenPromise;
  if (!(await chrome.offscreen.hasDocument())) {
    if (!offscreenPromise) {
      offscreenPromise = chrome.offscreen
        .createDocument({
          url: playerURL,
          reasons: ["AUDIO_PLAYBACK"],
          justification:
            "Play local narration, track spoken words and keep playback independent of web pages."
        })
        .finally(() => {
          offscreenPromise = null;
        });
    }
    await offscreenPromise;
  }
}

export async function player(type, fields = {}) {
  if (["stop", "pause", "resume", "adjust"].includes(type)) {
    if (!(await chrome.offscreen.hasDocument())) return { absent: true };
  } else {
    await ensurePlayer();
  }
  const send = () => chrome.runtime.sendMessage({ to: "player", type, ...fields });
  try {
    return await send();
  } catch (error) {
    if (["stop", "pause", "resume", "adjust"].includes(type)) return { absent: true };
    // Chrome can reclaim a silent document between hasDocument and send.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await ensurePlayer();
    return send();
  }
}

export async function availability(details = false) {
  let capabilities;
  try {
    capabilities = await native({ op: "status", details });
    capabilities.connected = true;
  } catch (error) {
    capabilities = { connected: false, error: error.message };
  }
  return capabilities;
}

export async function resolveVoice(prefs) {
  if (prefs.voice !== "device") {
    const tools = await availability();
    if (tools[prefs.voice]) return prefs.voice;
    if (prefs.voice === "personal") {
      throw new Error(tools.error || "Train your personal voice in Selah or select the Study voice.");
    }
    if (tools.neutral) return "neutral";
    if (tools.system) return "system";
  }
  const { voices } = await player("devices");
  if (voices?.length) return "device";
  throw new Error("No local voice found. Open Selah to check the voice companion or device voices.");
}
