"use strict";
const assert = require("node:assert/strict");
const { launch, print, until, highlighted } = require("./harness.cjs");
(async () => {
  const b = await launch();
  const { tab, current, openPopup } = b;
  const root = "https://sample.example.test/";
  const main =
    '<!doctype html><html lang="en"><style>body{font:24px/1.75 sans-serif}#scroller{overflow:auto;width:430px;height:95px;border:1px solid}#fill{height:800px}</style><main><div id="open"></div><div id="scroller"><div id="fill"></div><p id="scroll">Morning visitors often see birds along the shore.</p></div></main><iframe width="500" height="170" src="/frame"></iframe></html>';
  const frame = "<!doctype html><main><p>Reading a framed page makes this interesting.</p></main>";
  try {
    await tab.route(root + "**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html;charset=utf-8",
        body: route.request().url() === root ? main : frame
      })
    );
    await tab.goto(root);
    await tab.evaluate(() => {
      document.querySelector("#open").attachShadow({ mode: "open" }).innerHTML =
        "<p>Beyond the <b>window</b> we see the first flowers of spring.</p>";
    });
    const p = await openPopup();
    await p.click("#read");
    await until(async () => (await highlighted(tab)) === "Beyond", "word in shadow area", 10000);
    assert(
      await tab.evaluate(() => document.querySelector("#open").shadowRoot.adoptedStyleSheets.length > 0)
    );
    await tab.locator("#open b").click();
    await until(async () => (await highlighted(tab)) === "window", "click through shadow DOM");
    await tab.keyboard.press("Escape");
    await until(async () => !(await current()), "release");
    print("Reading and clicking inside open shadow root passed");
    const f = tab.frames().find((f) => f.url() === root + "frame");
    await f.evaluate(() => {
      const node = document.querySelector("p").firstChild;
      const r = document.createRange();
      r.setStart(node, 10);
      r.setEnd(node, 21);
      getSelection().addRange(r);
    });
    const pop = await openPopup();
    assert.equal(await pop.evaluate('document.getElementById("read").innerText'), "Read selection");
    await pop.click("#read");
    await until(async () => (await highlighted(f)) === "framed", "highlight in child frame");
    await until(async () => !(await current()), "selection end");
    assert.equal(await f.evaluate(() => getSelection().toString()), "framed page");
    await f.evaluate(() => getSelection().removeAllRanges());
    print("Frame selection and restoration passed");
    await tab.evaluate(() => {
      const node = document.querySelector("#scroll").firstChild;
      const r = document.createRange();
      r.selectNodeContents(node);
      getSelection().addRange(r);
    });
    assert.equal(await tab.evaluate(() => document.querySelector("#scroller").scrollTop), 0);
    const from = await openPopup();
    await from.click("#read");
    await until(async () => (await highlighted(tab)) === "Morning", "scrolling text");
    assert(await tab.evaluate(() => document.querySelector("#scroller").scrollTop > 0));
    await tab.keyboard.press("Escape");
    print("Following a current word into a nested scrolling element passed");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
