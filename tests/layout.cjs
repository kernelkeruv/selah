"use strict";
const assert = require("node:assert/strict"),
  http = require("node:http");
const { launch, until, print, sleep, highlighted, snap } = require("./harness.cjs");
const article =
  "<!doctype html><html lang=en><meta charset=utf-8><title>Notes from the garden</title><style>" +
  "body{margin:0;background:#fffdf9;color:#25223f;font:21px/1.68 Georgia}nav{font:600 14px system-ui;padding:20px 8vw;border-block-end:1px solid #dedde9;color:#55468a}article{max-width:760px;margin:45px auto;padding-inline:20px}h1{font:normal 48px Georgia;letter-spacing:-1.7px}h2{font-size:30px}aside,footer,.related-posts{font:14px system-ui;color:#645f73}a{color:#5945a3}li{padding-left:8px}blockquote{border-inline-start:4px solid #9f89ed;padding-left:16px}pre{margin-top:330px}code{font-size:16px}table{border-collapse:collapse}td,th{padding:8px;border:1px solid #aaa}</style>" +
  "<nav>GARDEN JOURNAL &nbsp; / &nbsp; Archive</nav><main><article><h1>Listening for the first signs of spring</h1>" +
  '<p id="lead">We found a narrow <strong>strip of sunlight</strong> near the <em>garden wall</em> this morning. It was barely wide enough for the two of us to stand side by side, but the ground was already warm.</p>' +
  '<h2>A quieter kind of change</h2><p id="second">Beneath the dry leaves, a <a href="#t">green tip</a> had broken through the soil. I marked the spot with a small stone so we could find it again tomorrow.</p>' +
  "<ol start=3><li>Take the same path every day.</li><li>Record what changes each week.</li></ol>" +
  "<blockquote>The smallest bud may be the first thing you see.</blockquote>" +
  "<pre>hidden_code sample</pre><table><tr><th>Date</th><th>Notes</th></tr><tr><td>Monday</td><td>Sunny</td></tr></table>" +
  '<figure><figcaption>Seedlings</figcaption></figure><div class="related-posts">Clutter</div><aside>Sidebar</aside>' +
  '<div hidden>Hidden</div><textarea>Unsaved writing</textarea><input type="password" value="sensitive"></article></main><footer>Policies</footer></html>';

async function test() {
  const s = http.createServer((q, r) => {
    r.writeHead(200, { "Content-Type": "text/html; charset=UTF-8" });
    r.end(article);
  });
  await new Promise((resolve) => s.listen(0, "127.0.0.1", resolve));
  const b = await launch({ bare: true });
  const { tab, worker, current, openPopup } = b;
  try {
    await tab.goto("http://127.0.0.1:" + s.address().port);
    let pop = await openPopup();
    const prefs = () => worker.evaluate(async () => (await chrome.storage.local.get("prefs")).prefs || {});
    const take = async (name) => {
      await sleep(470);
      assert(
        await pop.evaluate("document.body.scrollWidth<=396 && document.body.scrollHeight<=600"),
        "popup bounds"
      );
      await pop.shot(name);
    };
    const change = async (id, value) => {
      await pop.evaluate(
        "(()=>{const el=document.getElementById(" +
          JSON.stringify(id) +
          ");el.value=" +
          JSON.stringify(String(value)) +
          ";el.dispatchEvent(new Event('input'));el.dispatchEvent(new Event('change'));})()"
      );
      await until(async () => (await prefs())[id] === value, id + " preference");
    };
    const inspect = async (wanted) =>
      worker.evaluate(async (wanted) => {
        const [tab] = await chrome.tabs.query({ active: true });
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: async (input) => {
            const t = globalThis.__selahReader.text;
            if (input === "dock") {
              const el = document.querySelector("[data-selah-reader]");
              const shadow = el && chrome.dom.openOrClosedShadowRoot(el);
              if (!shadow) return null;
              const paper = shadow.querySelector(".paper");
              const box = (t) => {
                let r = t.getBoundingClientRect();
                return [r.x + r.width / 2, r.y + r.height / 2];
              };
              return {
                title: paper.querySelector("h3")?.innerText,
                em: paper.querySelector(".italic")?.innerText,
                mode: el.dataset.player,
                hidden: !el.offsetHeight,
                controls: Object.fromEntries(
                  [...shadow.querySelectorAll("button[title],.grip")].map((x) => [x.title, box(x)])
                ),
                font: getComputedStyle(paper).fontSize,
                marks: [...CSS.highlights.keys()],
                width: el.getBoundingClientRect().width
              };
            }
            const words = t.page({ skipCode: true, ...input });
            return {
              text: words.map((w) => w.text).join(" "),
              types: words.sections.map((x) => x.kind),
              markers: words.sections.filter((x) => x.kind === "item").map((x) => x.marker)
            };
          },
          args: [wanted]
        });
        return result;
      }, wanted);
    const page = await inspect({});
    assert(page.text.includes("strip of sunlight") && page.text.includes("green tip"));
    assert(!/(hidden_code|Archive|Sidebar|Clutter|Policies|Hidden|Unsaved|sensitive)/.test(page.text));
    assert.deepEqual(page.types.slice(0, 7), [
      "heading",
      "paragraph",
      "heading",
      "paragraph",
      "item",
      "item",
      "quote"
    ]);
    assert.deepEqual(page.markers, ["3.", "4."]);
    const full = await inspect({ scope: "full", skipCode: false });
    assert(
      full.text.includes("Archive") &&
        full.text.includes("Policies") &&
        full.text.includes("Clutter") &&
        full.text.includes("hidden_code")
    );
    assert(!/Unsaved|sensitive|Hidden/.test(full.text));
    assert.equal(
      (await inspect({ scope: "headings" })).text,
      "Listening for the first signs of spring A quieter kind of change"
    );
    const stripped = (
      await inspect({ lists: false, links: false, headings: false, tables: false, figures: false })
    ).text;
    assert(!/Date|Seedlings|green tip|Take the|Listening for the/.test(stripped));
    await pop.click("#pageTab");
    await until(
      () => pop.evaluate("document.getElementById('stats').textContent.includes('words')"),
      "article summary"
    );
    await take("page");
    if (process.env.SELAH_ARTIFACTS) {
      await pop.close();
      pop = await openPopup();
      await pop.click("#pageTab");
      await until(() => pop.evaluate("!document.getElementById('review').disabled"), "show review");
    }
    await pop.click("#review");
    const checkReview = async (pattern) =>
      until(
        () =>
          pop.evaluate(
            'document.getElementById("blockRange").textContent.includes(' + JSON.stringify(pattern) + ")"
          ),
        "review " + pattern
      );
    await checkReview("12 checked");
    const group = '[data-block="1"]';
    await pop.click(group);
    await checkReview("11 checked");
    assert(await pop.evaluate("document.querySelector('#parts div:nth-child(2) button').disabled"));
    await take("review");
    await pop.click("#backToPage");
    await until(
      () => pop.evaluate("document.getElementById('stats').textContent.includes('11 blocks of 12')"),
      "skipped block summary"
    );
    await pop.click("#fromPage");
    await until(async () => !!(await highlighted(tab)), "read checked blocks");
    await tab.keyboard.press("]");
    await until(async () => (await highlighted(tab)) === "A", "skipped the unchecked paragraph");
    await tab.keyboard.press("Escape");
    await until(async () => !(await current()), "finish checked blocks");
    pop = await openPopup();
    await pop.click("#pageTab");
    await until(
      () => pop.evaluate("!document.getElementById('review').disabled"),
      "review available after reopening popup"
    );
    await pop.click("#review");
    await checkReview("11 checked");
    await pop.click("#restoreAll");
    await checkReview("12 checked");
    await pop.click("#parts div:nth-child(4) button");
    await until(async () => (await highlighted(tab)) === "Beneath", "jump from the paragraph preview");
    await tab.keyboard.press("Escape");
    await until(async () => !(await current()), "finish preview jump");
    pop = await openPopup();
    await pop.click("#pageTab");
    await until(() => pop.evaluate("!document.getElementById('review').disabled"), "review enabled");
    await pop.click("#review");
    await checkReview("12 checked");
    await tab.evaluate(() => {
      let node = document.querySelector("#second");
      node.replaceWith(node.cloneNode(true));
    });
    await pop.click("#parts div:nth-child(4) button");
    await until(
      () => pop.evaluate("document.getElementById('note').textContent.includes('page changed')"),
      "stale preview rejected"
    );
    assert(!(await current()));
    print("Skip, restore, start at a paragraph, reopen the popup and reject a stale preview passed.");
    await change("scope", "headings");
    await until(
      () => pop.evaluate("document.getElementById('stats').textContent.includes('2 blocks')"),
      "heading summary"
    );
    await change("scope", "main");
    await change("paragraphPause", 500);
    await pop.click("#playerTab");
    await pop.click('[data-mode="reader"]');
    await until(async () => (await prefs()).player === "reader", "reading view choice");
    await until(
      () =>
        pop.evaluate("document.querySelector('[data-mode=reader]').getAttribute('aria-pressed')==='true'"),
      "player ready"
    );
    await change("playerWidth", 740);
    await change("textSize", 21);
    await change("opacity", 95);
    await change("opacity", 100);
    await until(
      () => pop.evaluate("document.getElementById('widthValue').textContent==='740 px'"),
      "stored width displayed"
    );
    await take("player");
    print("Structure, clutter removal, page filters, reading estimate and player controls passed.");
    await pop.click("#listenTab");
    await pop.click("#read");
    await until(async () => !!(await highlighted(tab)), "first timed word");
    await tab.keyboard.press("Space");
    await until(async () => (await current())?.paused, "pause");
    const info = await inspect("dock");
    assert.equal(info.width, 740);
    assert.equal(info.font, "21px");
    assert(info.title.includes("Listening for"));
    assert.equal(info.em, "garden");
    assert(info.marks.some((x) => x.startsWith("selahparagraph")));
    const token = (await current()).token;
    await snap(tab, "reflow", false);
    const clickControl = async (name) => {
      const dock = await inspect("dock");
      const coords = dock.controls[name];
      assert(coords?.[0] > 0, "Missing " + name);
      await tab.mouse.click(...coords);
    };
    await clickControl("Hide player · Alt Shift Z to show");
    await until(async () => (await inspect("dock"))?.hidden, "player hidden");
    assert((await current()).paused);
    assert.equal((await current()).token, token);
    assert(await highlighted(tab));
    await tab.keyboard.press("Alt+Shift+z");
    await until(async () => (await inspect("dock"))?.mode === "reader", "reading view restored");
    await clickControl("Show standard player");
    await until(async () => (await inspect("dock"))?.mode === "bar", "standard restored");
    let grip = (await inspect("dock")).controls["Drag sideways to resize"];
    await tab.mouse.move(...grip);
    await tab.mouse.down();
    await tab.mouse.move(grip[0] - 60, grip[1], { steps: 6 });
    await tab.mouse.up();
    await until(async () => (await prefs()).playerWidth === 620, "resizing with pointer");
    await snap(tab, "bar", false);
    await clickControl("Minimize player");
    await until(async () => (await inspect("dock"))?.mode === "compact", "mini");
    assert.equal((await inspect("dock")).width, 244);
    await snap(tab, "mini", false);
    assert.equal((await current()).token, token);
    await tab.keyboard.press("Space");
    await tab.keyboard.press("]");
    await until(async () => (await highlighted(tab)) === "We", "next paragraph");
    await tab.keyboard.press("[");
    await until(async () => (await highlighted(tab)) === "Listening", "previous paragraph");
    await tab.keyboard.press("Escape");
    await until(async () => !(await current()), "stopped");
    assert.deepEqual(await tab.evaluate(() => [...CSS.highlights.keys()]), []);
    print(
      "Reflowed headings and italics, paragraph tint, hide and restore, drag resizing, mini mode and paragraph jumps passed."
    );
    pop = await openPopup();
    await pop.click("#pageTab");
    await pop.click("#paragraph");
    await until(async () => (await tab.locator("[data-selah-reader]").count()) === 1, "pick message");
    const rc = await tab.locator("#second").boundingBox();
    await tab.mouse.click(rc.x + 19, rc.y + 15);
    await until(async () => !!(await highlighted(tab)), "single paragraph");
    assert.equal((await current()).mode, "paragraph");
    await tab.keyboard.press("Space");
    pop = await openPopup();
    const blockSize = (await tab.locator("#second").innerText()).split(/\s+/).length;
    await until(
      async () =>
        (await pop.evaluate("document.querySelector('#position').textContent")).endsWith("/ " + blockSize),
      "selected paragraph word count"
    );
    await pop.click("#playerTab");
    await pop.click('[data-mode="hidden"]');
    await until(async () => (await inspect("dock"))?.hidden, "hide from popup");
    await pop.click('[data-mode="bar"]');
    await until(async () => (await inspect("dock"))?.mode === "bar", "restore from popup");
    await pop.close();
    await tab.keyboard.press("Escape");
    print("Picking an individual paragraph and popup visibility controls passed.");
  } finally {
    await b.close();
    s.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exit(1);
});
