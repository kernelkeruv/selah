const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const http = require("node:http");
const { launch, app, print, until, sleep, snap, send, highlighted } = require("./harness.cjs");

async function check() {
  const withTraining = process.argv.includes("--train");
  const browser = await launch();
  const { tab, current, defaultVoice } = browser;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html;charset=UTF-8" });
    res.end(
      "<!doctype html><html><body><main><p>The morning sky is full of quiet surprises.</p></main></body></html>"
    );
  });
  try {
    await tab.goto(app + "/studio.html");
    await tab.waitForSelector('body[data-ready="true"]');
    assert.equal(await tab.locator("#alert").innerText(), "");
    assert.equal(await tab.locator("#voice").inputValue(), defaultVoice);
    assert.equal(await tab.locator("#record").isDisabled(), true);
    const initially = await send(tab, "tools");
    assert(initially[defaultVoice] && initially.trainer && !initially.personal && !initially.count);
    await snap(tab, "voice-studio");
    await tab.locator("#preview").click();
    await tab.waitForSelector("#sampleText:visible");
    await until(
      () => tab.locator("#sampleText").evaluate((el) => [...el.children].some((c) => c.style.background)),
      "voice preview timing"
    );
    await tab.locator("#preview").click();
    await tab.locator("#consent").check();
    await tab.locator("#record").click();
    await tab.waitForSelector("#level:visible");
    const attempt = await tab.evaluate(
      (voice) => chrome.runtime.sendMessage({ to: "worker", type: "preview", voice }),
      defaultVoice
    );
    assert(!attempt.ok && attempt.error.includes("Finish recording"));
    await until(
      async () => (await tab.locator("#duration").innerText()).startsWith("0:02"),
      "two seconds of simulated microphone"
    );
    await tab.locator("#record").click();
    await tab.waitForSelector("#review:visible");
    assert(await tab.locator("#take").evaluate((e) => e.duration >= 1.5 && e.src.startsWith("blob:")));
    await tab.locator("#discard").click();
    assert((await send(tab, "preview", { voice: defaultVoice })).audio, "recording releases narration");
    assert.equal((await send(tab, "tools")).count, 0);
    print("Studio voice preview and microphone simulation, review and discard passed.");
    await tab.locator('nav a[href="#settings"]').click();
    await tab.waitForSelector("#settings:visible");
    await snap(tab, "settings");
    await tab.locator("#captions").uncheck();
    await until(async () => !(await send(tab, "config")).prefs.captions, "saving preferences");
    await tab.locator("#captions").check();
    await tab.locator('nav a[href="#guide"]').click();
    await tab.waitForSelector("#guide:visible");
    await snap(tab, "guide");
    await tab.locator('nav a[href="#studio"]').click();
    await tab.waitForSelector("#studio:visible");
    await tab.setViewportSize({ width: 360, height: 800 });
    assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await snap(tab, "narrow");
    await tab.setViewportSize({ width: 1280, height: 970 });
    if (!process.env.SELAH_FIXTURES) return;
    for (let i = 0; i < (withTraining ? 8 : 1); i++) {
      await tab.locator("#upload").setInputFiles(path.join(process.env.SELAH_FIXTURES, i + ".wav"));
      await tab.waitForSelector("#review:visible");
      await tab.locator("#save").click();
      await until(
        async () => Number(await tab.locator("#clipCount").innerText()) === i + 1,
        "saving take " + (i + 1)
      );
    }
    await tab.locator("#library summary").click();
    await tab.locator("#takes li button").first().click();
    await until(
      () =>
        tab
          .locator("#takes li button")
          .first()
          .evaluate((b) => !!b.querySelector('[d^="M5 5h14"]')),
      "preview saved take"
    );
    await tab.locator("#takes li button").first().click();
    await tab.locator("#library summary").click();
    print("Saved WAV import and playback passed.");
    if (withTraining) {
      assert(await tab.locator("#train").isEnabled());
      await snap(tab, "ready-to-train");
      await tab.locator("#train").click();
      await tab.waitForSelector("#cancel:visible");
      const page = await browser.context.newPage();
      await tab.close();
      await browser.reconnect(page);
      await sleep(1300);
      await page.goto(app + "/studio.html");
      await page.waitForSelector('body[data-ready="true"]');
      const state = await until(
        async () => {
          const tools = await send(page, "tools");
          if (tools.running) {
            await sleep(1800);
            return false;
          }
          return tools;
        },
        "training after reopening studio",
        2400000
      );
      assert(state.personal && state.job.phase === "ready", JSON.stringify(state.job));
      print("Training finished after studio was closed and reopened.", state.current);
      await page.waitForSelector("#testVoice:visible");
      assert.equal(await page.locator("#voice").inputValue(), defaultVoice);
      await page.locator("#testVoice").click();
      await page.waitForSelector("#sampleText:visible");
      await page.locator("#testVoice").click();
      await page.locator("#useVoice").click();
      await until(
        async () => (await send(page, "config")).prefs.voice === "personal",
        "personal voice selection"
      );
      await snap(page, "personal-ready");
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const reader = await browser.context.newPage();
      await reader.goto("http://127.0.0.1:" + server.address().port);
      const bc = await browser.context.browser().newBrowserCDPSession();
      const { targetInfos } = await bc.send("Target.getTargets", { filter: [{ type: "tab" }] });
      const target = targetInfos.find((t) => t.url === reader.url());
      await bc.send("Extensions.triggerAction", { id: new URL(app).hostname, targetId: target.targetId });
      await until(
        async () => (await browser.targets()).some((t) => t.url === app + "/popup.html"),
        "new tab popup"
      );
      const popup = await browser.target(
        (await browser.targets()).find((t) => t.url === app + "/popup.html").targetId
      );
      await until(() => popup.evaluate("document.body?.dataset.ready"), "personal voice popup");
      await popup.click("#read");
      await until(
        async () => ["morning", "sky", "is", "full", "of"].includes(await highlighted(reader)),
        "personal voice moving on a web page",
        15000
      );
      assert.equal((await current()).voice, "personal");
      await reader.close();
      await page.bringToFront();
      await page.locator("#voice").selectOption(defaultVoice);
      await until(async () => (await send(page, "config")).prefs.voice === defaultVoice, "switching back");
      await page.locator("#erase").click();
      await page.locator("#confirmAction").click();
      await until(async () => (await send(page, "tools")).count === 0, "erase personal data");
      assert((await send(page, "tools"))[defaultVoice]);
      print("My voice playback, default voice switch and profile erase passed.");
    } else {
      await tab.locator("#erase").click();
      await tab.locator("#confirmAction").click();
      await until(async () => (await send(tab, "tools")).count === 0, "erase profile");
    }
    const profiles = path.join(browser.home, ".local/share/selah/profiles");
    assert(!fs.existsSync(profiles) || fs.readdirSync(profiles).length === 0);
  } finally {
    if (server.listening) server.close();
    await browser.close();
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
