import { DEFAULTS, ACTIONS, request, ruleFor, siteOf, voiceLabel } from "./settings.js";
import { $, caption, palette, populateVoices, rateInput, setRule, watchDevices } from "./ui.js";

let tabId,
  site,
  prefs,
  rules,
  locked = false;
function note(text) {
  $("note").textContent = text || "";
  $("note").hidden = !text;
}
function error(err) {
  note(err.message);
}
function studio(anchor) {
  chrome.tabs.create({ url: new URL("studio.html", import.meta.url).href + anchor });
  window.close();
}
$("studio").onclick = () => studio("");
$("settings").onclick = () => studio("#settings");

async function save(patch) {
  try {
    prefs = await request("prefs", { patch });
    if (!$("playerPanel").hidden) refreshPlayer();
  } catch (err) {
    error(err);
  }
}
function switches() {
  const rule = ruleFor(rules, site);
  for (const key of ACTIONS) {
    $(key).checked = rule[key];
    $(key).disabled = !site || locked;
  }
}
for (const key of ACTIONS) {
  $(key).onchange = async (e) => {
    const value = e.target.checked;
    locked = true;
    try {
      const change = setRule(site, { [key]: value });
      for (const item of ACTIONS) $(item).disabled = true;
      rules = await change;
      note(
        !value
          ? ""
          : key === "screen"
            ? "Focus and alerts are on. Choose Browse for heading and link keys."
            : key === "replies"
              ? "Listening for new assistant replies on this site."
              : key === "pages"
                ? "Reading starts on the next page load."
                : "Click any ordinary word. Links still open normally."
      );
    } catch (err) {
      error(err);
    } finally {
      locked = false;
      switches();
    }
  };
}
let lastStatus;
async function update() {
  const state = await request("current");
  if (state && state.player && state.player !== prefs.player) {
    const data = await request("config");
    Object.assign(prefs, data.prefs);
    refreshPlayer();
  }
  const active = state && !["idle", "picking"].includes(state.status);
  $("active").hidden = !active;
  $("idle").hidden = !!active;
  if (!active) {
    lastStatus = null;
    return;
  }
  const title =
    {
      selection: "Selection",
      page: "Web page",
      pages: "Web page",
      reply: "Latest reply",
      replies: "New reply",
      paragraph: "Paragraph",
      focus: "Explore",
      screen: "Screen reader",
      click: "From this word"
    }[state.mode] || "Reading";
  const info = { paused: "Paused", preparing: "Preparing", waiting: "Waiting for more" }[state.status];
  $("now").textContent =
    (state.tabId === tabId ? title : "Another tab") + " · " + (info || voiceLabel(state.voice));
  $("position").textContent = state.current.toLocaleString() + " / " + state.total.toLocaleString();
  $("progress").style.width = (state.current / state.total) * 100 + "%";
  if (lastStatus !== state.status) {
    lastStatus = state.status;
    const paused = state.status === "paused";
    caption("pause", paused ? "play" : "pause", paused ? "Resume" : "Pause");
  }
}
async function command(action) {
  note("");
  try {
    const result = await request("command", { tabId, action });
    if (result?.error) throw new Error(result.error);
    if (["read", "pick", "reply", "browse", "page", "paragraph"].includes(action)) window.close();
    else await update();
  } catch (err) {
    error(err);
  }
}
for (const action of ["read", "browse", "pick", "pause", "stop", "previous", "next", "latest"])
  $(action).onclick = () => command(action === "latest" ? "reply" : action);

async function init() {
  const [[tab], config] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    request("config")
  ]);
  tabId = tab?.id;
  site = siteOf(tab?.url);
  ({ prefs, rules } = config);
  $("site").textContent = site === "file://" ? "Local files" : site ? new URL(site).host : "Unavailable";
  switches();
  bindPanels();
  rateInput(prefs, save);
  palette(prefs.colour, save);
  $("follow").checked = prefs.follow;
  $("follow").onchange = (e) => save({ follow: e.target.checked });
  $("voice").onchange = (e) => {
    save({ voice: e.target.value });
    note("");
  };
  if (site) {
    request("inspect", { tabId })
      .then((info) => {
        if (info.error) throw new Error(info.error);
        $("read").disabled = $("pick").disabled = $("browse").disabled = false;
        caption("read", "play", info.selection ? "Read selection" : "Read page");
        $("latest").hidden = !info.hasReply;
      })
      .catch(error);
  } else note("Open a regular web page to read aloud.");
  await update();
  setInterval(() => update().catch(() => {}), 400);
  const tools = await request("tools");
  populateVoices(tools, prefs);
  if (!tools[prefs.voice] && prefs.voice !== "device" && site && !(tools.system && prefs.voice === "study")) {
    note(
      tools.neutral && prefs.voice === "study"
        ? "The study voice is missing. English narrator will read instead."
        : "The selected voice is unavailable. Check Voice studio for local options."
    );
  }
  watchDevices((voices) => {
    populateVoices(tools, prefs, voices);
    if (site && !tools.connected && voices.length && prefs.voice === "study")
      note("The Selah companion is offline. Using a local device voice.");
  });
  document.body.dataset.ready = "true";
}
init().catch(error);

let revision = 0;
async function previewPage() {
  const serial = ++revision;
  if (!site) {
    $("stats").textContent = "Open a regular web page to preview it.";
    $("paragraph").disabled = $("fromPage").disabled = true;
    return;
  }
  try {
    const result = await request("command", { tabId, action: "summary" });
    if (serial !== revision) return;
    $("stats").textContent = result.count
      ? result.blocks.toLocaleString() +
        (result.truncated ? "+" : "") +
        (result.blocks === 1 ? " block" : " blocks") +
        (result.blocks !== result.total ? " of " + result.total.toLocaleString() : "") +
        "  ·  " +
        result.count.toLocaleString() +
        " words  ·  about " +
        Math.max(1, Math.round(result.count / (150 * prefs.rate))) +
        " min"
      : "No matching text. Try Full page or select a passage.";
    $("review").disabled = !result.total;
    $("excerpt").textContent = result.excerpt;
    $("excerpt").title = result.excerpt;
    $("fromPage").disabled = !result.count;
  } catch (err) {
    if (serial === revision) $("stats").textContent = err.message;
  }
}
function refreshPlayer() {
  for (const btn of document.querySelectorAll("[data-mode]"))
    btn.setAttribute("aria-pressed", btn.dataset.mode === prefs.player);
  $("playerHint").textContent = {
    hidden:
      "Audio and highlights continue. Choose a mode here or press Alt Shift Z on the page to bring the player back.",
    compact: "A small strip with the essential controls. Expand it from the page or change modes here.",
    bar: "Follow the spoken words in a floating bar. Press Alt Shift Z on the page to hide or show it.",
    reader: "A larger reading pane keeps headings, lists and paragraphs together. Click any word to jump."
  }[prefs.player];
  for (const k of ["playerWidth", "textSize", "placement", "font", "opacity"]) {
    if (document.activeElement !== $(k)) $(k).value = prefs[k];
  }
  for (const k of ["shade", "captions"]) $(k).checked = prefs[k];
  for (const k of ["playerWidth", "textSize", "opacity"]) $(k).oninput?.();
  $("playerWidth").disabled = $("textSize").disabled = $("font").disabled = prefs.player === "compact";
}
function bindPanels() {
  const views = ["listen", "page", "player"];
  for (const name of views) {
    $(name + "Tab").onclick = async () => {
      $("reviewPanel").hidden = true;
      for (const k of views) {
        $(k + "Tab").setAttribute("aria-pressed", k === name);
        $(k + "Panel").hidden = k !== name;
      }
      note("");
      if (name === "page") await previewPage();
      if (name === "player") {
        prefs = (await request("config")).prefs;
        refreshPlayer();
      }
    };
  }
  for (const key of [
    "headings",
    "lists",
    "tables",
    "links",
    "figures",
    "skipClutter",
    "code",
    "shade",
    "captions"
  ]) {
    const id = key === "code" ? "skipCode" : key;
    $(key).checked = key === "code" ? !prefs.skipCode : prefs[key];
    $(key).onchange = async () => {
      await save({ [id]: key === "code" ? !$(key).checked : $(key).checked });
      if (!$("pagePanel").hidden) previewPage();
    };
  }
  for (const key of ["scope", "font", "placement"]) {
    $(key).value = prefs[key];
    $(key).onchange = async () => {
      await save({ [key]: $(key).value });
      if (key === "scope") {
        $("headings").disabled = prefs.scope === "headings";
        $("skipClutter").disabled = prefs.scope === "full";
        previewPage();
      }
    };
  }
  $("headings").disabled = prefs.scope === "headings";
  $("skipClutter").disabled = prefs.scope === "full";
  for (const [id, output, unit] of [
    ["playerWidth", "widthValue", " px"],
    ["textSize", "fontValue", " px"],
    ["paragraphPause", "delay", " ms"],
    ["opacity", "alphaValue", "%"]
  ]) {
    const el = $(id);
    el.value = prefs[id];
    el.oninput = () => {
      $(output).textContent = el.value + unit;
    };
    el.onchange = () => save({ [id]: Number(el.value) });
    el.oninput();
  }
  for (const btn of document.querySelectorAll("[data-mode]")) {
    btn.onclick = async () => {
      await save({ player: btn.dataset.mode });
      refreshPlayer();
    };
  }
  $("resetPlayer").onclick = async () => {
    const keys = ["player", "playerWidth", "textSize", "font", "opacity", "placement", "shade", "captions"];
    await save(Object.fromEntries(keys.map((key) => [key, DEFAULTS[key]])));
    refreshPlayer();
  };
  bindReview();
  $("paragraph").onclick = () => command("paragraph");
  $("fromPage").onclick = () => command("page");
  refreshPlayer();
}

function bindReview() {
  const names = {
    heading: "Heading",
    paragraph: "Paragraph",
    item: "List item",
    quote: "Quote",
    cell: "Table cell",
    code: "Code",
    caption: "Caption"
  };
  let page = 0,
    lastRevision,
    busy = false;
  async function show(extra = {}) {
    if (busy) return;
    busy = true;
    note("");
    const parts = $("parts");
    const scroll = extra.action === "change" ? parts.scrollTop : 0;
    const old = $("reviewPanel").hidden;
    if (old) {
      $("pagePanel").hidden = true;
      $("reviewPanel").hidden = false;
      $("backToPage").focus();
    }
    parts.setAttribute("aria-busy", "true");
    try {
      const data = await request("command", {
        tabId,
        action: "summary",
        detail: { page, list: true, revision: lastRevision, ...extra }
      });
      if (extra.action === "start") {
        window.close();
        return;
      }
      lastRevision = data.revision;
      parts.replaceChildren();
      for (const row of data.rows) {
        const line = document.createElement("div");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset.block = row.id;
        box.checked = row.include;
        box.setAttribute(
          "aria-label",
          "Include " + (names[row.kind] || "block") + " " + (row.id + 1) + ". " + row.text
        );
        box.onchange = () => {
          if (busy) {
            box.checked = row.include;
            return;
          }
          void show({ action: "change", id: row.id, include: box.checked });
        };
        const jump = document.createElement("button");
        jump.type = "button";
        jump.disabled = !row.include;
        jump.title = "Read from here · " + row.text;
        jump.setAttribute("aria-label", "Read from " + row.text);
        const kind = document.createElement("small");
        kind.textContent =
          row.id +
          1 +
          " · " +
          (names[row.kind] || "Text") +
          " · " +
          row.words +
          (row.words === 1 ? " word" : " words");
        const copy = document.createElement("span");
        copy.dir = "auto";
        copy.textContent = (row.marker ? row.marker + " " : "") + row.text;
        jump.onclick = () => void show({ action: "start", id: row.id });
        jump.append(kind, copy);
        line.append(box, jump);
        parts.append(line);
      }
      parts.scrollTop = scroll;
      if (extra.action === "change")
        parts.querySelector('[data-block="' + extra.id + '"]')?.focus({ preventScroll: true });
      $("restoreAll").disabled = data.total === data.blocks;
      $("earlier").disabled = !data.offset;
      $("later").disabled = !data.more;
      $("readChecked").disabled = !data.count;
      $("blockRange").textContent = !data.total
        ? "No blocks found"
        : data.offset +
          1 +
          "–" +
          (data.offset + data.rows.length) +
          " of " +
          data.total +
          (data.truncated ? "+" : "") +
          " · " +
          data.blocks +
          " checked";
    } catch (err) {
      $("pageTab").click();
      error(err);
    } finally {
      busy = false;
      parts.setAttribute("aria-busy", "false");
    }
  }
  $("review").onclick = () => {
    page = 0;
    void show();
  };
  $("backToPage").onclick = () => {
    $("pageTab").click();
    $("review").focus();
  };
  $("restoreAll").onclick = () => void show({ action: "restore" });
  $("earlier").onclick = () => {
    if (!busy) {
      page--;
      void show();
    }
  };
  $("later").onclick = () => {
    if (!busy) {
      page++;
      void show();
    }
  };
  $("readChecked").onclick = () => {
    if (!busy) command("page");
  };
}
