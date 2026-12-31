import { ACTIONS, ALL, SCRIPTS, active, cleanPrefs, patterns, ruleFor, siteOf } from "./settings.js";
import { availability, native, player, resolveVoice } from "./voice.js";

const MENU = [
  ["read", "Read page aloud", ["page"]],
  ["selection", "Read selection aloud", ["selection"]],
  ["pick", "Choose a starting word", ["page"]],
  ["paragraph", "Choose a paragraph", ["page"]],
  ["reply", "Read latest reply", ["page"]],
  ["browse", "Browse by heading or link", ["page"]],
  ["focus", "Speak current control", ["page", "editable", "link"]],
  ["pause", "Pause or resume", ["page", "selection"]],
  ["stop", "Stop reading", ["page", "selection"]]
];
const STUDIO = new URL("studio.html", import.meta.url).href;
const POPUP = new URL("popup.html", import.meta.url).href;
const PLAYER = new URL("player.html", import.meta.url).href;
const registration = "selah-sites";
let session = null;
let recordingPort = null;
let pending = null;
let changes = Promise.resolve();
const ready = (async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  const stored = await chrome.storage.session.get("playing");
  session = stored.playing || null;
})();

function serialize(fn) {
  const result = changes.then(fn, fn);
  changes = result.catch(() => {});
  return result;
}

function stateError(message) {
  throw new Error(message);
}

async function config() {
  const { prefs, rules = {} } = await chrome.storage.local.get(["prefs", "rules"]);
  return { prefs: cleanPrefs(prefs), rules };
}

function tell(who, msg) {
  return chrome.tabs.sendMessage(
    who.tabId,
    { to: "reader", ...msg },
    who.documentId ? { documentId: who.documentId } : { frameId: who.frameId ?? 0 }
  );
}

async function refreshPages() {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs.filter((t) => t.id >= 0).map((t) => chrome.tabs.sendMessage(t.id, { to: "reader", type: "reload" }))
  );
}

async function syncRules() {
  const { rules } = await config();
  const desired = new Set();
  for (const [site, rule] of Object.entries(rules)) {
    if (!active(rule)) continue;
    const origins = patterns(site);
    if (!origins.length || !(await chrome.permissions.contains({ origins }))) continue;
    for (const match of origins) desired.add(match);
  }
  if (active(rules[ALL] || {})) {
    for (const pattern of desired) {
      if (!pattern.startsWith("file:") && desired.has(pattern.split("://")[0] + "://*/*"))
        if (!pattern.includes("://*/")) desired.delete(pattern);
    }
  }
  const matches = [...desired].sort();
  const installed = await chrome.scripting.getRegisteredContentScripts({ ids: [registration] });
  const spec = {
    id: registration,
    matches,
    js: SCRIPTS,
    allFrames: true,
    runAt: "document_idle",
    persistAcrossSessions: true,
    world: "ISOLATED"
  };
  if (matches.length) {
    if (installed.length) await chrome.scripting.updateContentScripts([spec]);
    else await chrome.scripting.registerContentScripts([spec]);
  } else if (installed.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [registration] });
  }
}

async function updateRule(site, patch, remove = false) {
  const origins = patterns(site);
  if (!origins.length) stateError("Choose a normal web page first.");
  const { rules } = await config();
  const rule = { ...rules[site] };
  if (remove) delete rules[site];
  else {
    for (const key of ACTIONS) {
      if (typeof patch[key] === "boolean") rule[key] = patch[key];
    }
    if (site !== ALL && typeof patch.selector === "string")
      rule.selector = patch.selector.trim().slice(0, 300);
    if (active(rule) && !(await chrome.permissions.contains({ origins }))) {
      stateError("Allow site access to turn on automatic reading.");
    }
    if (active(rule) || rule.selector || (site !== ALL && active(rules[ALL] || {}))) rules[site] = rule;
    else delete rules[site];
  }
  await chrome.storage.local.set({ rules });
  await syncRules();
  await refreshPages();
  // Return site access to Chrome when the last feature using it is off.
  const inUse = Object.keys(rules)
    .filter((k) => active(rules[k]))
    .flatMap(patterns);
  const unused = origins.filter(
    (p) => !inUse.includes(p) && !(p !== "file:///*" && active(rules[ALL] || {}))
  );
  if (unused.length) await chrome.permissions.remove({ origins: unused }).catch(() => {});
  return rules;
}

async function updatePrefs(patch) {
  const { prefs } = await config();
  const next = cleanPrefs({ ...prefs, ...patch });
  await chrome.storage.local.set({ prefs: next });
  if (session) await player("adjust", { token: session.token, prefs: next });
  await refreshPages();
  return next;
}

async function inject(tabId, frameId) {
  if (!Number.isInteger(tabId) || tabId < 0) stateError("Choose a web page to read.");
  const run = (target) => chrome.scripting.executeScript({ target, files: SCRIPTS });
  try {
    const frames = await run(
      frameId === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] }
    );
    if (frames.length) return frames;
  } catch {
    if (frameId === undefined) {
      try {
        return await run({ tabId, frameIds: [0] });
      } catch {}
    }
  }
  stateError("Chrome cannot read this tab. Open a regular website and try again.");
}

async function inspect(tabId, frameId) {
  const frames = await inject(tabId, frameId);
  const probes = await Promise.all(
    frames.map(async (f) => {
      const who = { tabId, frameId: f.frameId, documentId: f.documentId };
      try {
        return { ...who, ...(await tell(who, { type: "inspect" })) };
      } catch {
        return { ...who, unavailable: true };
      }
    })
  );
  const available = probes.filter((p) => !p.unavailable);
  if (!available.length) stateError("Reload this page to connect Selah.");
  return available.find((p) => p.selection) || available.find((p) => p.frameId === 0) || available[0];
}

async function command(tabId, action, frameId, detail) {
  if (
    ["stop", "pause", "previous", "next", "toggle-player", "back-block", "next-block"].includes(action) &&
    session
  ) {
    const saved = session;
    try {
      return await tell(saved, { type: "command", action });
    } catch {
      await close(saved.token);
      return { status: "idle" };
    }
  }
  const page = await inspect(tabId, frameId);
  const result = await tell(page, { type: "command", action, detail });
  if (result?.error) stateError(result.error);
  return result;
}

function badge(who, text) {
  const tabId = who.tabId;
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: "#5945ba" }).catch(() => {});
}

async function close(token, notify = true) {
  if (!session || token !== session.token) return;
  const prev = session;
  session = null;
  pending = null;
  badge(prev, "");
  await Promise.allSettled([
    chrome.storage.session.remove("playing"),
    player("stop", { token }),
    notify ? tell(prev, { type: "release", token }) : null
  ]);
}

function own(sender, token) {
  return (
    session &&
    session.token === token &&
    session.tabId === sender.tab?.id &&
    session.documentId === sender.documentId
  );
}

async function claim(sender, msg) {
  if (!/^[a-f0-9-]{36}$/.test(msg.token)) stateError("Invalid player.");
  const { prefs, rules } = await config();
  const rule = ruleFor(rules, siteOf(sender.url));
  const automatic = msg.mode === "pages" || msg.mode === "replies";
  if (recordingPort) {
    if (automatic) return { declined: true };
    stateError("Finish recording in Selah before reading aloud.");
  }
  if (msg.mode === "screen" && (!rule.screen || !sender.tab.active)) return { declined: true };
  if (automatic) {
    if (!rule[msg.mode] || sender.frameId !== 0 || !sender.tab.active) return { declined: true };
    if (session && (!session.automatic || session.tabId !== sender.tab.id)) return { declined: true };
  }
  if (session) await close(session.token);
  const voice = await resolveVoice(prefs);
  const next = {
    tabId: sender.tab.id,
    frameId: sender.frameId,
    documentId: sender.documentId,
    token: msg.token,
    voice,
    mode: msg.mode,
    automatic,
    segment: -1,
    paused: false
  };
  session = next;
  await chrome.storage.session.set({ playing: next });
  badge(next, "▶");
  return { voice, prefs };
}

function validWords(words) {
  return (
    Array.isArray(words) &&
    words.length > 0 &&
    words.length <= 36 &&
    words.every((w) => typeof w === "string" && w.length > 0 && w.length <= 150) &&
    words.join(" ").length <= 260
  );
}

function prepare(who, words) {
  const key = JSON.stringify([who.token, who.voice, words]);
  const promise = native({ op: "say", voice: who.voice, words })
    .then((clip) => ({ clip }))
    .catch((error) => ({ error: error.message }));
  return { key, promise };
}

async function segment(sender, msg) {
  if (!own(sender, msg.token) || !validWords(msg.words)) return { stale: true };
  const who = session;
  const id = msg.segment;
  if (!Number.isInteger(id) || id <= who.segment) return { stale: true };
  who.segment = id;
  const key = JSON.stringify([who.token, who.voice, msg.words]);
  const next = pending;
  pending = null;
  await chrome.storage.session.set({ playing: who });
  if (!own(sender, msg.token) || id !== who.segment) return { stale: true };
  let sound;
  if (who.voice === "device") sound = { words: msg.words };
  else {
    const job = next?.key === key ? next : prepare(who, msg.words);
    const { clip, error } = await job.promise;
    if (!own(sender, msg.token) || id !== who.segment) return { stale: true };
    if (error || !clip?.audio || clip.times?.length !== msg.words.length)
      stateError(error || "The voice did not return word timings.");
    sound = { clip };
    if (validWords(msg.next)) pending = prepare(who, msg.next);
  }
  const { prefs } = await config();
  if (!own(sender, msg.token) || id !== who.segment) return { stale: true };
  const result = await player("play", {
    ...sound,
    token: who.token,
    segment: id,
    prefs,
    lang: String(msg.lang || "en").slice(0, 30),
    paused: who.paused
  });
  if (result?.error) stateError(result.error);
  if (who !== session) await player("stop", { token: who.token });
  return result;
}

async function clock(msg) {
  const who = session;
  if (!who || who.token !== msg.token || who.segment !== msg.segment) stateError("Reading finished.");
  try {
    await tell(who, {
      type: "clock",
      token: who.token,
      segment: msg.segment,
      action: msg.action,
      index: msg.index,
      error: msg.error
    });
  } catch {
    await close(who.token, false);
    stateError("The page has closed.");
  }
}

async function reader(msg, sender) {
  if (msg.type === "config") {
    const { prefs, rules } = await config();
    return { prefs, rule: ruleFor(rules, siteOf(sender.url)) };
  }
  if (msg.type === "claim") return serialize(() => claim(sender, msg));
  if (msg.type === "segment") return segment(sender, msg);
  if (!["release", "rate", "pause", "resume", "appearance"].includes(msg.type))
    stateError("Unknown reader request.");
  if (!own(sender, msg.token)) return { stale: true };
  const who = session;
  if (msg.type === "release") return serialize(() => close(msg.token, false));
  if (msg.type === "appearance") {
    const keys = ["placement", "player", "playerWidth", "textSize", "opacity", "font", "shade"];
    const patch = Object.fromEntries(
      keys.filter((key) => Object.hasOwn(msg.patch || {}, key)).map((key) => [key, msg.patch[key]])
    );
    return serialize(() => updatePrefs(patch));
  }
  if (msg.type === "rate") return serialize(() => updatePrefs({ rate: msg.rate }));
  if (msg.type === "pause" || msg.type === "resume") {
    who.paused = msg.type === "pause";
    badge(who, who.paused ? "Ⅱ" : "▶");
    await chrome.storage.session.set({ playing: who });
    return player(msg.type, { token: who.token });
  }
  stateError("Unknown reader request.");
}

async function control(msg, studio) {
  switch (msg.type) {
    case "config":
      return config();
    case "tools":
      return availability(studio);
    case "inspect":
      return inspect(msg.tabId);
    case "prefs":
      return serialize(() => updatePrefs(msg.patch));
    case "rule":
      return serialize(() => updateRule(msg.site, msg.patch || {}, msg.remove));
    case "command":
      return command(msg.tabId, msg.action, undefined, msg.detail);
    case "current":
      if (!session) return null;
      try {
        return { ...(await tell(session, { type: "status" })), tabId: session.tabId };
      } catch {
        if (session) await close(session.token, false);
        return null;
      }
    case "preview":
      if (recordingPort) stateError("Finish recording in Selah before previewing a voice.");
      if (!["personal", "study", "neutral", "system"].includes(msg.voice))
        stateError("Choose a local voice.");
      if (session) await close(session.token);
      return native({
        op: "say",
        voice: msg.voice,
        words: "Listen to the words as the light moves across the page.".split(" ")
      });
    case "studio":
      if (
        studio &&
        ["add", "remove", "erase", "train", "cancel", "listen", "rollback"].includes(msg.data?.op)
      ) {
        if (session && ["erase", "rollback"].includes(msg.data.op)) await close(session.token);
        const data = await native(msg.data);
        if (msg.data.op === "erase" && (await config()).prefs.voice === "personal")
          await updatePrefs({ voice: "study" });
        return data;
      }
  }
  stateError("Unknown extension request.");
}

async function route(msg, sender) {
  await ready;
  if (sender.id !== chrome.runtime.id) stateError("Invalid sender.");
  const page = (sender.url || "").split(/[?#]/)[0];
  if (page === PLAYER) {
    if (msg.type === "clock") return clock(msg);
  } else if (page === STUDIO || page === POPUP) return control(msg, page === STUDIO);
  else if (sender.tab && siteOf(sender.url)) return reader(msg, sender);
  stateError("This page is unavailable.");
}

// A recording tab owns a short, exclusive pause in narration. The port
// automatically goes away if the tab closes or the microphone fails.
chrome.runtime.onConnect.addListener((port) => {
  const page = (port.sender?.url || "").split(/[?#]/)[0];
  if (port.name !== "selah-recording" || port.sender?.id !== chrome.runtime.id || page !== STUDIO) {
    port.disconnect();
    return;
  }
  let open = true;
  port.onDisconnect.addListener(() => {
    open = false;
    if (recordingPort === port) recordingPort = null;
  });
  serialize(async () => {
    await ready;
    if (!open) return;
    if (recordingPort) {
      port.postMessage({ error: "Another Selah tab is recording." });
      return;
    }
    recordingPort = port;
    if (session) await close(session.token);
    if (open) port.postMessage({ ready: true });
  }).catch(() => port.disconnect());
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.to !== "worker") return;
  route(msg, sender)
    .then((value) => reply({ ok: true, value }))
    .catch((error) =>
      reply({
        ok: false,
        error: error?.message || "Reopen the reader and try again."
      })
    );
  return true;
});

function startFromTab(tabId, action, frameId) {
  ready
    .then(() => command(tabId, action, frameId))
    .catch(() => {
      if (tabId >= 0) {
        badge({ tabId }, "!");
        setTimeout(() => {
          if (!session || session.tabId !== tabId) badge({ tabId }, "");
        }, 3000);
      }
    });
}
chrome.contextMenus.onClicked.addListener((info, tab) => {
  startFromTab(tab?.id, String(info.menuItemId), info.frameId);
});
chrome.commands.onCommand.addListener((action, tab) => startFromTab(tab?.id, action));
chrome.tabs.onRemoved.addListener((id) => {
  ready.then(() => {
    if (session?.tabId === id) return close(session.token, false);
  });
});
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === "loading")
    ready.then(async () => {
      const who = session;
      if (!who || who.tabId !== id) return;
      // A full navigation destroys the originating document. A chat SPA may
      // change its address as the first answer arrives while keeping that DOM.
      try {
        await tell(who, { type: "status" });
      } catch {
        await close(who.token, false);
      }
    });
});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const [id, title, contexts] of MENU)
      chrome.contextMenus.create({
        id,
        title,
        contexts,
        documentUrlPatterns: ["http://*/*", "https://*/*", "file:///*"]
      });
  });
  serialize(syncRules);
});
chrome.runtime.onStartup.addListener(() => serialize(syncRules));
chrome.permissions.onRemoved.addListener(() =>
  serialize(async () => {
    const { rules } = await config();
    for (const [site, rule] of Object.entries(rules)) {
      if (active(rule) && !(await chrome.permissions.contains({ origins: patterns(site) })))
        delete rules[site];
    }
    await chrome.storage.local.set({ rules });
    await syncRules();
    await refreshPages();
  })
);
