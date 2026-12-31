"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const { launch, app, print, until, sleep, snap, send, highlighted } = require("./harness.cjs");

const html =
  '<!doctype html><html lang="en"><head><title>A morning walk</title><link rel="stylesheet" href="/style.css"></head><body>' +
  "<nav>Previous Home Next</nav><main><h1>A morning walk</h1>" +
  '<p id="intro">The light above the <strong>quiet</strong> hills grows brighter with every step.</p>' +
  '<p id="target">Following a <span id="word">narrow</span> path, we found a clear stream of water.</p>' +
  '<p id="inline">Hear the <span>rea<em>ding</em></span> continue across inline formatting.</p>' +
  '<div hidden>Concealed content</div><div aria-hidden="true">Screen reader ignored</div>' +
  '<pre><code>const code = "CodeSample";</code></pre><button id="button">Behaves normally</button>' +
  '<p contenteditable="true">Private draft</p><input type="password" value="unreadable">' +
  '<p class="off">Invisible decoration</p><p>Visit <a href="#link">the river</a> again tomorrow.</p>' +
  '<p id="link">At sunset, the water reflected the last rays of gold.</p></main><footer>Site footer</footer></body></html>';
const css =
  'body{background:#fffdf8;color:#273c37;margin:65px auto;max-width:820px;font:22px/1.65 "Noto Serif",serif} h1{font-weight:500;letter-spacing:-1px;margin:0} nav,footer,button,input,pre,[contenteditable]{font:14px system-ui;color:#627466}nav{border-bottom:1px solid #ddd9cb;padding-bottom:14px;margin-bottom:28px}.off{display:none}';
const serve = () =>
  http.createServer((req, res) => {
    const style = req.url === "/style.css";
    res.writeHead(200, {
      "Content-Type": style ? "text/css" : "text/html;charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'self'; script-src 'none'; require-trusted-types-for 'script'"
    });
    res.end(style ? css : html);
  });

async function run() {
  const browser = await launch();
  const { tab, current, worker, openPopup, context } = browser;
  const server = serve();
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = "http://127.0.0.1:" + server.address().port;
    await tab.goto(url);
    const original = await tab.locator("main").innerHTML();
    assert.equal(await tab.locator("[data-selah-reader]").count(), 0);
    const grants = await worker.evaluate(() => chrome.permissions.getAll());
    assert.deepEqual(grants.origins, []);
    const popup = await openPopup();
    await popup.shot("toolbar");
    assert.equal(await popup.evaluate('document.getElementById("voice").value'), browser.defaultVoice);
    assert.equal(
      await popup.evaluate('document.querySelectorAll("#listenPanel input.switch:checked").length'),
      1
    );
    assert(await popup.evaluate('document.querySelectorAll(".site input:not(:checked)").length===4'));
    await popup.click('[aria-label="Mint"]');
    await until(
      async () =>
        (await worker.evaluate(async () => (await chrome.storage.local.get("prefs")).prefs?.colour)) ===
        "#98e2bf",
      "saving mint"
    );
    await popup.click("#read");
    const words = [];
    await until(async () => {
      const word = await highlighted(tab);
      if (word && words.at(-1) !== word) words.push(word);
      return words.includes("morning");
    }, "local voice starts at page heading");
    assert.equal((await current()).voice, browser.defaultVoice);
    assert(!words.some((w) => ["Previous", "Home", "Next"].includes(w)));
    await until(async () => (await current())?.segment === 2, "next phrase");
    await until(
      async () => ["light", "above", "the", "quiet"].includes(await highlighted(tab)),
      "paragraph highlights"
    );
    await snap(tab, "reading");
    assert.equal(await tab.locator("main").innerHTML(), original);
    assert(
      await tab.evaluate(() =>
        Array.from(document.adoptedStyleSheets).some((s) => s.cssRules[0]?.cssText.includes("152, 226, 191"))
      )
    );
    await tab.keyboard.press("Space");
    await until(async () => (await current())?.paused, "pause");
    await sleep(150);
    const paused = await highlighted(tab);
    await sleep(640);
    assert.equal(await highlighted(tab), paused);
    const playing = await openPopup();
    assert.equal(await playing.evaluate('document.getElementById("pause").innerText'), "Resume");
    await playing.shot("paused");
    await playing.click("#pause");
    await until(async () => !(await current())?.paused, "popup resume");
    await until(async () => (await highlighted(tab)) !== paused, "audio resumes");
    await playing.close();
    await tab.keyboard.press("Escape");
    await until(async () => !(await current()), "escape releases reader");
    assert.equal(await highlighted(tab), "");
    assert.equal(await tab.locator("[data-selah-reader]").count(), 0);
    print(
      "Toolbar, default local voice, timing, mint colour, strict page CSP, pause, resume and stop passed."
    );

    await tab.evaluate(() => {
      const node = document.getElementById("inline");
      const range = document.createRange();
      range.setStart(node.firstChild, 5);
      range.setEnd(node.lastChild, 9);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
    const selection = await tab.evaluate(() => getSelection().toString());
    assert.equal(selection, "the reading continue");
    const readSelection = await openPopup();
    assert.equal(await readSelection.evaluate('document.getElementById("read").innerText'), "Read selection");
    await readSelection.click("#read");
    await until(async () => (await highlighted(tab)) === "reading", "word spanning inline tags");
    await until(async () => !(await current()), "end of selection");
    assert.equal(await tab.evaluate(() => getSelection().toString()), selection);
    assert.equal(await tab.locator("main").innerHTML(), original);
    await tab.evaluate(() => getSelection().removeAllRanges());
    const pick = await openPopup();
    await pick.click("#pick");
    await tab.waitForSelector("[data-selah-reader]");
    await tab.locator("#button").click();
    assert(!(await current()));
    await tab.locator("#word").click();
    await until(async () => (await highlighted(tab)) === "narrow", "click a starting word");
    await tab.locator("#intro strong").click();
    await until(async () => (await highlighted(tab)) === "quiet", "click to seek");
    await tab.keyboard.press("Escape");
    await until(async () => !(await current()), "release after click");
    assert.equal(await tab.locator("main").innerHTML(), original);
    print(
      "Exact selection, cross-node word, restore selection, ignore button, click to read and seek passed."
    );

    const [id] = await worker.evaluate(async () =>
      (await chrome.tabs.query({ active: true })).map((t) => t.id)
    );
    const content = async (func, args = []) =>
      worker.evaluate(
        async ({ id, func, args }) => {
          // Static test helpers run in the extension's isolated world only.
          const functions = {
            list: () => globalThis.__selahReader.text.page({ skipCode: true }).map((w) => w.text),
            clock: () => globalThis.__selahReader.text.chunk([{ text: "T".repeat(150) }], 0).values,
            reload: () => chrome.runtime.sendMessage({ to: "worker", type: "config" }),
            safety: () =>
              chrome.runtime.sendMessage({ to: "worker", type: "studio", data: { op: "status" } }),
            profile: async () => {
              try {
                return await chrome.storage.local.get("profile");
              } catch {
                return null;
              }
            }
          };
          return (
            await chrome.scripting.executeScript({ target: { tabId: id }, func: functions[func], args })
          )[0].result;
        },
        { id, func, args }
      );
    const contentWords = await content("list");
    assert.deepEqual(
      contentWords,
      (
        "A morning walk The light above the quiet hills grows brighter with every step. " +
        "Following a narrow path, we found a clear stream of water. Hear the reading continue across inline formatting. " +
        "Visit the river again tomorrow. At sunset, the water reflected the last rays of gold."
      ).split(" ")
    );
    assert.deepEqual(await content("clock"), ["long identifier"]);
    assert.equal((await content("safety")).ok, false);
    assert.equal((await content("profile"))?.profile, undefined);
    assert.equal((await content("reload")).value.prefs.voice, "study");
    assert.equal(await tab.evaluate(() => typeof globalThis.__selahReader), "undefined");
    assert.deepEqual((await worker.evaluate(() => chrome.permissions.getAll())).origins, []);
    assert.equal(await tab.locator("main").innerHTML(), original);
    print(
      "Hidden, editable, code and navigation filtering, content isolation and temporary site access passed."
    );

    const toolbar = await openPopup();
    await toolbar.click("#read");
    await until(async () => !!(await highlighted(tab)), "play before navigating away");
    await tab.goto(url + "/next");
    await until(async () => !(await current()), "navigation stops playback");
    await sleep(1000);
    assert.equal(await highlighted(tab), "");
    const controls = await openPopup();
    const opening = context.waitForEvent("page", { timeout: 7500 });
    await controls.click("#studio");
    const local = await opening;
    await local.waitForURL(app + "/studio.html", { timeout: 7500 });
    await local.waitForSelector('body[data-ready="true"]');
    const config = await send(local, "config");
    assert.equal(config.prefs.colour, "#98e2bf");
    assert.deepEqual(config.rules, {});
    const data = await worker.evaluate(() => chrome.storage.local.get(null));
    assert.deepEqual(Object.keys(data).sort(), ["prefs", "profile"]);
    print("Navigation, no automatic playback by default and no persisted page content passed.");
  } finally {
    server.close();
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
