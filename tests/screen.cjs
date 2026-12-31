"use strict";
// The system-only fixture has no neural models, training assets or existing browser settings.
const http = require("node:http");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { launch, app, sleep, until, snap, print, highlighted } = require("./harness.cjs");
const press = (key) => execFileSync("python3", [path.join(__dirname, "confirm-fixture.py"), key]);

async function check() {
  assert(process.env.SELAH_DISPLAY_PID);
  const originServer = http.createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html;charset=UTF-8");
    res.end(
      "<!doctype html><title>Field notes</title><style>body{max-width:630px;font:22px/1.55 system-ui;margin:48px auto;color:#26223d}h1,h2{font-family:serif}label,button,input{font:inherit}button{padding:4px 10px}label{display:block;margin:14px 0}</style>" +
        '<main><h1>Observing the night sky</h1><p>Open a notebook and watch the stars. A bright moon will soon rise above the trees.</p><button id="save" aria-label="Save observation">Save</button>' +
        '<a href="#second">To the next chapter</a><h2 hidden>Hidden heading</h2><h2 id="second">Tracking the seasons</h2>' +
        '<label>Reminders <input type="checkbox" id="check"></label><label>Passphrase <input type="password" id="private" value="PRIVATE_VALUE"></label>' +
        '<label for="note">Comments</label><textarea id="note">SECRET_DRAFT</textarea><div role="status" id="live"></div><div id="editor" contenteditable="true">PRIVATE_TEXT</div></main>'
    );
  });
  await new Promise((r) => originServer.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + originServer.address().port;
  const b = await launch({ headless: false, bare: true });
  const { tab, worker, current, openPopup } = b;
  try {
    await tab.goto(url);
    let popup = await openPopup();
    assert.equal(await popup.evaluate("document.getElementById('voice').value"), "system");
    await popup.shot("system");
    await popup.click("#read");
    await until(async () => !!(await highlighted(tab)), "system voice and timings");
    assert.equal((await current()).voice, "system");
    await tab.keyboard.press("Escape");
    await until(async () => !(await current()), "stopped");
    await tab.focus("#save");
    await sleep(150);
    assert(!(await current()));
    popup = await openPopup();
    await popup.evaluate("document.getElementById('screen').click()");
    await sleep(950);
    press("allow");
    await until(
      () =>
        worker.evaluate(async () =>
          Object.values((await chrome.storage.local.get("rules")).rules || {}).some((r) => r.screen)
        ),
      "focus grant"
    );
    await popup.close().catch(() => {});
    await tab.bringToFront();
    const isolated = (fn) =>
      worker.evaluate(async (callback) => {
        const [target] = await chrome.tabs.query({ active: true, currentWindow: true });
        return (
          await chrome.scripting.executeScript({
            target: { tabId: target.id },
            func: (action) => {
              if (action === "log") {
                globalThis.captured = [];
                const send = chrome.runtime.sendMessage.bind(chrome.runtime);
                chrome.runtime.sendMessage = (msg, ...rest) => {
                  if (msg.type === "segment") globalThis.captured.push(msg.words.join(" "));
                  return send(msg, ...rest);
                };
                return true;
              }
              if (action === "labels")
                return Array.from(document.querySelectorAll("input,textarea,[contenteditable]"), (el) =>
                  globalThis.__selahReader.screen.describe(el)
                );
              if (action === "clear") {
                globalThis.captured.length = 0;
                return;
              }
              return globalThis.captured;
            },
            args: [callback]
          })
        )[0].result;
      }, fn);
    assert(await isolated("log"));
    const waitFor = async (str) =>
      until(async () => (await isolated("get")).some((line) => line.includes(str)), str);
    await tab.focus("#check");
    await waitFor("Reminders, checkbox, not checked");
    await tab.keyboard.press("Space");
    await waitFor("Reminders, checkbox, checked");
    await tab.keyboard.press("Tab");
    await waitFor("Passphrase, password field");
    await tab.keyboard.type("bkph");
    await tab.keyboard.press("Tab");
    await waitFor("Comments, multiline edit");
    assert(!/PRIVATE|SECRET|bkph/.test(JSON.stringify([await isolated("labels"), await isolated("get")])));
    print("Local eSpeak fallback, focus events, control states and password and draft exclusion passed.");
    await tab.focus("#save");
    await waitFor("Save observation, button");
    await isolated("clear");
    press("focus");
    await waitFor("Save observation, button");
    await tab.keyboard.press("Alt+Shift+m");
    await waitFor("Browse mode.");
    await tab.keyboard.press("h");
    await waitFor("Tracking the seasons, heading level 2");
    await tab.keyboard.press("Shift+h");
    await waitFor("Observing the night sky, heading level 1");
    await tab.keyboard.press("k");
    await waitFor("To the next chapter, link");
    assert.equal(await tab.evaluate(() => document.activeElement.localName), "a");
    assert.equal(await tab.locator("[data-selah-reader]").getAttribute("aria-hidden"), "true");
    await tab.focus("#note");
    await tab.keyboard.press("End");
    await tab.keyboard.type("hkp");
    assert((await tab.inputValue("#note")).endsWith("hkp"));
    await tab.focus("#save");
    await tab.keyboard.press("Escape");
    await until(async () => !(await current()), "leave browse mode");
    await tab.evaluate(() => (document.getElementById("live").textContent = "Observation archived."));
    await waitFor("Observation archived.");
    await sleep(500);
    await tab.evaluate(() => (document.getElementById("live").textContent = "Observation archived."));
    await sleep(440);
    assert.equal((await isolated("get")).filter((s) => s === "Observation archived.").length, 1);
    assert(!JSON.stringify(await isolated("get")).includes("Hidden heading"));
    print(
      "Keyboard focus command, browse forward and back, ordinary editing and live announcement deduplication passed."
    );
    const studio = await b.context.newPage();
    await studio.goto(app + "/studio.html");
    await studio.waitForSelector("body[data-ready=true]");
    assert.equal(await studio.locator("#voice").inputValue(), "system");
    assert(await studio.locator("#record").isDisabled());
    await studio.locator("#preview").click();
    await studio.waitForSelector("#sampleText span[style]", { state: "visible", timeout: 5000 });
    await snap(studio, "system-studio");
    print("Standalone browser preview and local training availability passed.");
  } catch (error) {
    console.error(b.errors);
    throw error;
  } finally {
    await b.close();
    originServer.close();
  }
}
check().catch((e) => {
  console.error(e);
  process.exit(1);
});
