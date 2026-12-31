"use strict";
// Drive the actual toolbar popup and native bridge on a disposable Chrome
// for Testing profile. Never connect to an existing browser or real account.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
const project = path.resolve(__dirname, "..");
const ext = process.env.SELAH_EXTENSION_DIRECTORY || path.join(project, "extension");
const id = "edijggmdldgaahlmnpgegnjalkabglmd";
const manifest = JSON.parse(fs.readFileSync(path.join(ext, "manifest.json"), "utf8"));
const app = new URL(".", "chrome-extension://" + id + "/" + manifest.action.default_popup).href.slice(0, -1);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const out = process.env.SELAH_ARTIFACTS;
const print = (...args) => console.log(...args);

async function until(fn, description, ms = 7500) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await sleep(45);
  }
  throw Error("Timed out waiting for " + description);
}

function fixtureHome(dir) {
  const home = path.join(dir, "home");
  const installed = ".local/share/selah/runtime";
  const legacy = ".local/share/revelation-reader/narration";
  const sub = fs.existsSync(path.join(os.homedir(), installed, "base/voice.onnx")) ? installed : legacy;
  const asr = ".cache/torch/hub/checkpoints/wav2vec2_fairseq_base_ls960_asr_ls960.pth";
  for (const item of [sub + "/venv", sub + "/base", legacy + "/active.onnx", asr]) {
    if (process.env.SELAH_BARE_TEST || !fs.existsSync(path.join(os.homedir(), item))) continue;
    const dest = path.join(home, item);
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    fs.symlinkSync(path.join(os.homedir(), item), dest);
  }
  return home;
}

async function launch({ companion = true, headless = true, bare = false } = {}) {
  const executablePath = process.env.CHROME_FOR_TESTING || chromium.executablePath();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "selah-test-"));
  const home = bare ? path.join(temp, "model-free-home") : fixtureHome(temp);
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const launchDir = path.join(temp, "profile");
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local/share")
  };
  if (companion) {
    // Brave looks up user registrations under XDG_CONFIG_HOME even when a
    // custom --user-data-dir is provided. Both paths are inside this fixture.
    const registration = /brave/i.test(path.basename(executablePath))
      ? ["--browser", "BraveSoftware/Brave-Browser"]
      : ["--test-profile", launchDir];
    execFileSync("python3", [path.join(project, "scripts/install.py"), ...registration], { env });
  }
  const errors = [];
  const context = await chromium.launchPersistentContext(launchDir, {
    executablePath,
    channel: "chromium",
    headless,
    env,
    viewport: { width: 1280, height: 850 },
    args: [
      "--disable-extensions-except=" + ext,
      "--load-extension=" + ext,
      "--enable-unsafe-extension-debugging",
      "--mute-audio",
      "--disable-background-networking",
      "--disable-component-update",
      "--no-first-run",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--window-size=1300,980",
      "--ozone-override-screen-size=1440,1080",
      ...(headless ? [] : ["--ozone-platform=x11"])
    ]
  });
  context.on("weberror", (error) => errors.push(error.error().message));
  const worker =
    context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker", { timeout: 6000 }));
  assert.equal(worker.url(), app + "/background.js");
  const tab = context.pages()[0];
  tab.setDefaultTimeout(7500);
  const browser = await context.browser().newBrowserCDPSession();
  let cdp = await context.newCDPSession(tab);
  const reconnect = async (page) => {
    cdp = await context.newCDPSession(page);
  };
  const current = () => worker.evaluate(async () => (await chrome.storage.session.get("playing")).playing);
  async function target(targetId) {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: false });
    let seq = 0;
    function rpc(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        function clear() {
          clearTimeout(cancel);
          cdp.off("Target.receivedMessageFromTarget", message);
          cdp.off("Target.detachedFromTarget", detached);
        }
        const cancel = setTimeout(() => {
          clear();
          reject(Error("Target timeout " + method));
        }, 7500);
        function detached(event) {
          if (event.sessionId === sessionId) {
            clear();
            resolve({});
          }
        }
        function message(event) {
          if (event.sessionId !== sessionId) return;
          const response = JSON.parse(event.message);
          if (response.id !== id) return;
          clear();
          if (response.error) return reject(Error(response.error.message));
          resolve(response.result);
        }
        cdp.on("Target.receivedMessageFromTarget", message);
        cdp.on("Target.detachedFromTarget", detached);
        cdp
          .send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) })
          .catch((e) => {
            clear();
            reject(e);
          });
      });
    }
    async function evaluate(expression) {
      const answer = await rpc("Runtime.evaluate", {
        expression,
        returnByValue: true,
        userGesture: true,
        awaitPromise: true
      });
      if (answer.exceptionDetails)
        throw Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
      return answer.result?.value;
    }
    return {
      rpc,
      evaluate,
      async click(selector) {
        const box = await evaluate(
          "(()=>{const b=document.querySelector(" +
            JSON.stringify(selector) +
            ');if(!b||b.disabled||!b.getClientRects().length)return null;b.scrollIntoView({block:"nearest"});const {x,y,width,height}=b.getBoundingClientRect();return {x:x+width/2,y:y+height/2}})()'
        );
        assert(box, "Button is unavailable " + selector);
        for (const type of ["mousePressed", "mouseReleased"]) {
          await rpc("Input.dispatchMouseEvent", { ...box, type, button: "left", clickCount: 1 });
        }
      },
      async shot(name) {
        if (!out) return;
        await sleep(1750);
        const data = await rpc("Page.captureScreenshot", { captureBeyondViewport: true });
        fs.writeFileSync(path.join(out, name + ".png"), Buffer.from(data.data, "base64"));
      },
      async close() {
        await evaluate("window.close()").catch(() => {});
        await sleep(130);
      }
    };
  }
  const targets = async () => (await cdp.send("Target.getTargets")).targetInfos;
  async function openPopup(activeTab = tab) {
    const page =
      (await browser.send("Target.getTargets", { filter: [{ type: "tab" }] })).targetInfos.find(
        (t) => t.embedderData?.tabActive && t.url === activeTab.url()
      ) ||
      (await browser.send("Target.getTargets", { filter: [{ type: "tab" }] })).targetInfos.find(
        (t) => t.url === activeTab.url()
      );
    assert(page, "Active tab target not found");
    await browser.send("Extensions.triggerAction", { id, targetId: page.targetId });
    if (!headless) await sleep(1700);
    const popup = await until(
      async () => (await targets()).find((t) => t.url === app + "/popup.html"),
      "toolbar popup"
    );
    const p = await target(popup.targetId);
    await until(() => p.evaluate("document.body?.dataset.ready"), "popup initialization");
    await until(
      () =>
        p.evaluate('!document.getElementById("read").disabled || !document.getElementById("note").hidden'),
      "popup page inspection"
    );
    return p;
  }
  async function close() {
    await context.close();
    fs.rmSync(temp, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  }
  const defaultVoice = fs.existsSync(path.join(home, ".local/share/revelation-reader/narration/active.onnx"))
    ? "study"
    : [".local/share/selah/runtime", ".local/share/revelation-reader/narration"].some((d) =>
          fs.existsSync(path.join(home, d, "base/voice.onnx"))
        )
      ? "neutral"
      : "system";
  return {
    temp,
    home,
    tab,
    context,
    current,
    errors,
    worker,
    openPopup,
    close,
    targets,
    target,
    reconnect,
    defaultVoice
  };
}
async function send(extensionPage, type, fields = {}) {
  const result = await extensionPage.evaluate(
    async ({ type, fields }) => chrome.runtime.sendMessage({ to: "worker", type, ...fields }),
    { type, fields }
  );
  assert(result?.ok, result?.error || "No response to " + type);
  return result.value;
}
const highlighted = (page) =>
  page.evaluate(() =>
    [...CSS.highlights]
      .filter(([key]) => key.startsWith("selahspoken"))
      .flatMap(([, h]) => [...h].map((r) => r.toString()))
      .join("")
  );
async function snap(tab, name, fullPage = true) {
  if (out) await tab.screenshot({ path: path.join(out, name + ".png"), fullPage, caret: "initial" });
}
module.exports = { launch, app, project, print, until, sleep, snap, send, highlighted };
