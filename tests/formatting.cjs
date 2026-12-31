"use strict";
const assert = require("node:assert/strict");
const { launch, print, until, highlighted, sleep } = require("./harness.cjs");
async function test() {
  const b = await launch({ bare: true });
  const { tab, worker, openPopup, current } = b;
  const root = "https://columns.example.test/";
  try {
    await tab.route(root + "**", (route) =>
      route.fulfill({
        contentType: "text/html;charset=utf-8",
        body:
          "<!doctype html><html lang=en><meta charset=utf-8><style>body{font:19px/1.5 system-ui;margin:24px}p{margin:1em 0}table{border-spacing:8px}</style><body>" +
          '<div id="account">Outside words</div><main><article>' +
          "<table><thead><tr><th>Day</th><th>Weather</th></tr></thead><tbody><tr><td>Friday</td><td>Clear sky</td></tr></tbody></table>" +
          "<p>Clouds — then <strong>the sun.</strong> 你好世界！</p>" +
          "<ol reversed><li>Last</li><li value=7>Value</li><li>Previous</li></ol>" +
          '<div id=lines style="white-space:pre-line">One line\nSecond line<br>Third line</div>' +
          "<details><summary>Collapsed</summary><p>This stays private</p></details>" +
          '<div id=shadow></div><div aria-hidden=true>Skip</div><span style="opacity:0">Invisible</span>' +
          '<p hidden>Hidden</p><div style="-webkit-text-security:disc">Masked</div>' +
          '<div id="more"></div></article></main></body></html>'
      })
    );
    await tab.goto(root);
    await tab.evaluate(() => {
      const shadow = document.querySelector("#shadow").attachShadow({ mode: "open" });
      shadow.textContent = "An open\nshadow.";
    });
    let popup = await openPopup();
    const inspect = (scope = {}) =>
      worker.evaluate(async (scope) => {
        const [tab] = await chrome.tabs.query({ active: true });
        return (
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: (options) => {
              const api = globalThis.__selahReader;
              if (options.mode === "view") {
                const host = document.querySelector("[data-selah-reader]");
                const sr = host && chrome.dom.openOrClosedShadowRoot(host);
                if (!sr) return null;
                const panel = sr.querySelector(".panel");
                const rect = host.getBoundingClientRect();
                return {
                  cells: [...sr.querySelectorAll(".paper th,.paper td")].map((v) => v.textContent),
                  rows: sr.querySelectorAll(".paper tr").length,
                  p: sr.querySelector(".paper p")?.textContent,
                  width: rect.width,
                  position: rect.top,
                  overflow: panel.scrollWidth - panel.clientWidth,
                  opacity: sr.querySelector(".panel").style.getPropertyValue("--alpha"),
                  font: getComputedStyle(sr.querySelector(".paper")).fontFamily,
                  fontSize: getComputedStyle(sr.querySelector(".paper")).fontSize,
                  tint: [...CSS.highlights.keys()].some((k) => k.startsWith("selahparagraph"))
                };
              }
              const words = api.text.page(options);
              return words.sections.map((block) => ({
                marker: block.marker,
                text: words
                  .slice(block.start, block.end)
                  .map((w) => w.text)
                  .join(" ")
              }));
            },
            args: [scope]
          })
        )[0].result;
      }, scope);
    const blocks = await inspect();
    assert.deepEqual(
      blocks.slice(0, 4).map((x) => x.text),
      ["Day", "Weather", "Friday", "Clear sky"]
    );
    assert.deepEqual(
      blocks.slice(5, 8).map((x) => x.marker),
      ["3.", "7.", "6."]
    );
    assert.deepEqual(
      blocks.slice(8).map((x) => x.text),
      ["One line", "Second line", "Third line", "Collapsed", "An open shadow."]
    );
    assert.deepEqual(await inspect({ scope: "headings" }), []);
    await popup.click("#playerTab");
    await popup.click('[data-mode="reader"]');
    const set = async (k, v) => {
      const script =
        "(()=>{const el=document.getElementById(" +
        JSON.stringify(k) +
        ");el.value=" +
        JSON.stringify(v) +
        ";el.dispatchEvent(new Event('input'));el.dispatchEvent(new Event('change'));})()";
      await popup.evaluate(script);
      await until(
        () =>
          worker.evaluate(async ({ k, v }) => (await chrome.storage.local.get("prefs")).prefs[k] === v, {
            k,
            v
          }),
        "saving " + k
      );
    };
    await set("playerWidth", 320);
    await set("font", "mono");
    await set("placement", "top");
    await set("textSize", 36);
    await set("opacity", 70);
    await popup.click("#shade");
    await popup.click("#listenTab");
    await popup.click("#read");
    await until(async () => !!(await highlighted(tab)), "table playing");
    await tab.keyboard.press("Space");
    await until(async () => (await current())?.paused, "paused");
    const view = () => inspect({ mode: "view" });
    const before = await view();
    assert.deepEqual(before.cells, ["Day", "Weather", "Friday", "Clear sky"]);
    assert.equal(before.rows, 2);
    assert.equal(before.overflow, 0, JSON.stringify(before));
    assert(before.position < 25 && before.width === 320);
    assert(!before.tint);
    assert.equal(before.opacity, "0.7");
    assert.equal(before.fontSize, "36px");
    assert.match(before.font, /mono/);
    await tab.setViewportSize({ width: 310, height: 370 });
    await sleep(100);
    const small = await view();
    assert(small.width <= 310 && small.overflow === 0, JSON.stringify(small));
    await tab.setViewportSize({ width: 1280, height: 850 });
    await tab.keyboard.press("Escape");
    await until(async () => !(await current()), "stop");
    print(
      "Preformatted lines, reversed lists, plain shadow text, hidden content, table rows and top placement in a narrow viewport passed."
    );
    await tab.evaluate(() => {
      document.getElementById("more").replaceChildren(
        ...Array.from({ length: 52 }, (_, i) => {
          const p = document.createElement("p");
          p.textContent = "Extra paragraph " + (i + 1);
          return p;
        })
      );
    });
    popup = await openPopup();
    await popup.click("#playerTab");
    await popup.click("#resetPlayer");
    await until(
      () => worker.evaluate(async () => (await chrome.storage.local.get("prefs")).prefs.player === "bar"),
      "reset"
    );
    await popup.click("#pageTab");
    await until(() => popup.evaluate("!document.getElementById('review').disabled"), "review");
    await popup.click("#review");
    const range = (label) =>
      until(
        () =>
          popup.evaluate(
            'document.getElementById("blockRange").textContent.includes(' + JSON.stringify(label) + ")"
          ),
        "blocks " + label
      );
    await range("1–24 of 65");
    await popup.click("#later");
    await range("25–48");
    await popup.click("#later");
    await range("49–65");
    await popup.click('[data-block="64"]');
    await range("64 checked");
    await popup.click("#earlier");
    await range("25–48");
    await popup.click("#restoreAll");
    await range("65 checked");
    await popup.close();
    await tab.evaluate(
      () => (document.querySelector("article").innerHTML = "<ul><li>Only one bullet</li></ul>")
    );
    assert.deepEqual(await inspect({ lists: false }), []);
    assert.deepEqual(await inspect({ scope: "full", lists: false }), [{ text: "Outside words" }]);
    print(
      "Paging through a long article, resetting playback defaults and honouring an empty set of main-text filters passed."
    );
  } finally {
    await b.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
