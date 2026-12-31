"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const { launch, app, print, until, sleep, send, highlighted } = require("./harness.cjs");

async function lifecycle(url) {
  const b = await launch();
  const { tab, context, openPopup, current, worker } = b;
  try {
    await tab.goto(url + "/plain");
    const pop = await openPopup();
    await until(() => pop.evaluate('!document.getElementById("read").disabled'), "plain text available");
    assert.equal(
      await pop.evaluate('document.querySelector("[data-shortcut=read]").innerText'),
      "Alt Shift V"
    );
    await pop.click("#read");
    await until(async () => (await highlighted(tab)) === "Plain", "read plain text with skip code enabled");
    await tab.keyboard.press("Space");
    await until(async () => (await current())?.paused, "pause on a text page");
    const old = await current();
    // Normal mode exercises Chrome's real silence timeout. The faster
    // variant forces the exact disposal event through the extension API.
    if (process.argv.includes("--idle")) {
      await sleep(34000);
    } else {
      await worker.evaluate(() => chrome.offscreen.closeDocument());
    }
    assert(!(await worker.evaluate(() => chrome.offscreen.hasDocument())), "audio document has expired");
    assert((await current()).paused);
    await tab.keyboard.press("Space");
    await until(
      async () => (await current())?.token !== old.token && (await current())?.voice === b.defaultVoice,
      "resume after the audio document expired",
      10000
    );
    await until(
      async () => ["paper", "gives", "many", "people"].includes(await highlighted(tab)),
      "resume from the current word",
      10000
    );
    print("Plain text and resume after Chrome expired the audio document passed.");
    const first = await current();
    const second = await context.newPage();
    await second.goto(url + "/other");
    const settings = await context.newPage();
    await settings.goto(app + "/studio.html#settings");
    await settings.waitForSelector('body[data-ready="true"]');
    const target = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.active)?.id);
    assert(target >= 0);
    await second.bringToFront();
    const id = await worker.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id);
    // Use the activeTab grant from an actual toolbar invocation.
    const other = await b.openPopup(second);
    await until(
      () => other.evaluate('document.querySelector("#now").innerText.includes("Another tab")'),
      "other tab controller"
    );
    await other.close();
    await send(settings, "command", { tabId: id, action: "read" });
    await until(async () => (await highlighted(second)) === "Another", "new tab playback");
    assert.notEqual(first.token, (await current()).token);
    assert.equal(await highlighted(tab), "");
    assert.equal(await tab.locator("[data-selah-reader]").count(), 0);
    await second.close();
    await until(async () => !(await current()), "release on tab close");
    await settings.close();
    print("Single reader across tabs, replacement, highlight removal and tab close passed.");
  } finally {
    await b.close();
  }
}

async function disconnected(url) {
  const b = await launch({ companion: false });
  const { tab, context, openPopup, current } = b;
  try {
    await tab.goto(url + "/other");
    const popup = await openPopup();
    await until(() => popup.evaluate('!document.getElementById("read").disabled'), "connected page");
    assert(await popup.evaluate('document.querySelector("#voice option[value=personal]").disabled'));
    await popup.close();
    const studio = await context.newPage();
    await studio.goto(app + "/studio.html");
    await studio.waitForSelector('body[data-ready="true"]');
    assert(await studio.locator("#missing").isVisible());
    const command = 'python3 "$HOME/dev/selah/scripts/install.py" --browser ';
    assert.equal(await studio.locator("#installCommand").textContent(), command + "google-chrome");
    await studio.locator("#installBrowser").selectOption("BraveSoftware/Brave-Browser");
    assert.equal(
      await studio.locator("#installCommand").textContent(),
      command + "BraveSoftware/Brave-Browser"
    );
    assert.equal(
      await studio.locator("#checkCommand").textContent(),
      command + "BraveSoftware/Brave-Browser --check"
    );
    await studio.locator("#retryCompanion").click();
    await until(
      async () => (await studio.locator("#connectionResult").textContent()).startsWith("Still offline"),
      "companion recheck"
    );
    for (const id of ["consent", "train", "import", "record"])
      assert(await studio.locator("#" + id).isDisabled());
    const state = await send(studio, "tools");
    assert.equal(state.connected, false);
    assert.equal((await send(studio, "config")).prefs.voice, "study");
    const local = await studio.evaluate(
      () => speechSynthesis.getVoices().filter((v) => v.localService).length
    );
    await tab.bringToFront();
    const second = await openPopup();
    await until(() => second.evaluate('!document.getElementById("read").disabled'), "reader ready");
    await second.click("#read");
    if (!local) {
      await until(
        () => second.evaluate('document.getElementById("note").innerText.includes("No local voice")'),
        "clear missing voice message"
      );
      assert(!(await current()));
    } else {
      await until(async () => (await current())?.voice === "device", "local voice fallback");
      await tab.keyboard.press("Escape");
    }
    print(
      "Missing companion, disabled enrollment and " +
        (local ? "local device fallback" : "no local browser voice warning") +
        " passed."
    );
  } finally {
    await b.close();
  }
}
async function run() {
  const server = http.createServer((req, res) => {
    const plain = req.url === "/plain";
    res.writeHead(200, { "Content-Type": (plain ? "text/plain" : "text/html") + ";charset=utf-8" });
    res.end(
      plain
        ? "Plain paper gives many people a simple place to write the notes they want to keep for another day. A second sentence begins here."
        : "<!doctype html><main><p data-nosnippet>Another window looks out on the brightest hill.</p></main>"
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  try {
    await lifecycle(url);
    await disconnected(url);
  } finally {
    server.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
