"use strict";
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const project = path.resolve(__dirname, "..");

async function check() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selah-guide-"));
  const source = path.join(tmp, "A reader's file #1");
  const browser = await chromium.launch({
    channel: "chromium",
    executablePath: process.env.CHROME_FOR_TESTING || chromium.executablePath(),
    headless: true
  });
  const errors = [];
  try {
    fs.mkdirSync(source);
    for (const n of ["START-HERE.html", "docs", "extension", "scripts", "engine", "cli", "selah"])
      fs.cpSync(path.join(project, n), path.join(source, n), { recursive: true });
    const page = await browser.newPage({ viewport: { width: 1100, height: 910 } });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (!r.url().startsWith("file:")) errors.push("Unexpected network request");
    });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          async writeText(s) {
            window.copied = s;
          }
        }
      })
    );
    await page.goto(pathToFileURL(path.join(source, "START-HERE.html")).href);
    await page.selectOption("#installBrowser", "BraveSoftware/Brave-Browser", { timeout: 5000 });
    for (const [sel, want] of [
      ['[data-copy="url"]', "brave://extensions"],
      ['[data-copy="folder"]', path.join(source, "extension")],
      [
        "#copyInstaller",
        "python3 '" +
          path.join(source, "scripts/install.py").replaceAll("'", "'\\''") +
          "' --browser BraveSoftware/Brave-Browser"
      ]
    ]) {
      await page.click(sel);
      assert.equal(await page.evaluate(() => window.copied), want);
    }
    const home = path.join(tmp, "test home");
    fs.mkdirSync(home);
    const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config") };
    for (const selector of ["#installCommand", "#checkCommand"]) {
      const command = await page.locator(selector).textContent();
      const log = execFileSync("/bin/sh", ["-c", command], { env, encoding: "utf8", cwd: home });
      assert(log.includes("timed words in memory."));
    }
    const cli = path.join(home, ".local/bin/selah");
    assert.equal(
      execFileSync(cli, ["--extension"], { env, encoding: "utf8" }).trim(),
      path.join(source, "extension")
    );
    assert.equal(
      execFileSync(cli, ["--guide"], {
        env: { ...env, DISPLAY: "", WAYLAND_DISPLAY: "" },
        encoding: "utf8"
      }).trim(),
      path.join(source, "START-HERE.html")
    );
    await page.selectOption("#installBrowser", "google-chrome");
    for (const name of ["review", "player", "page"]) {
      await page.click('[data-shot="' + name + '"]');
      await page.locator("#toolbar").evaluate((i) => i.decode());
      assert((await page.locator("#toolbar").getAttribute("src")).endsWith("/" + name + ".png"));
    }
    for (const width of [1100, 800, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 920 });
      await page.evaluate(() => window.scrollTo(0, 0));
      const size = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.equal(size, width, "Guide overflow at " + width + "px");
      if (process.env.SELAH_ARTIFACTS && [1100, 390].includes(width))
        await page.screenshot({ path: path.join(process.env.SELAH_ARTIFACTS, "setup-" + width + ".png") });
    }
    assert.deepEqual(errors, []);
    console.log(
      "Offline guide, copied commands, quoted paths, installed folder lookup and mobile width passed."
    );
  } finally {
    await browser.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
