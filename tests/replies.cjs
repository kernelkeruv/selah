const http = require("node:http");
const path = require("node:path");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { launch, app, until, print, sleep, highlighted, send, snap } = require("./harness.cjs");

const head =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Reply reader</title><style>' +
  "body{background:#fffefa;color:#183331;max-width:790px;margin:50px auto;font:21px/1.7 system-ui}" +
  "h1{font:42px/1.3 Georgia,serif}article{margin:28px 0}button{margin-right:14px}" +
  "[data-message-author-role=user]{background:#eef1ec;padding:10px 20px;border-radius:20px;margin-left:120px}" +
  "textarea{min-width:65%;border:1px solid #e5e0d0;padding:15px;border-radius:10px}</style></head><body><main>";
const tail = "</main></body></html>";
const historic =
  '<div data-message-author-role="user">An earlier question</div>' +
  '<article data-turn="assistant"><div data-message-author-role="assistant" data-message-id="old">' +
  '<div class="markdown prose">Old history must stay quiet.</div></div></article>';
const page =
  head +
  "<h1>Sunlight over the valley</h1><p>The morning was a wonderful surprise.</p>" +
  '<p id="pick"><span>Horizon</span> and sky meet above the trees.</p><a href="#work">A link</a><button>Click me</button>' +
  tail;
const chat =
  head +
  '<h1>Conversation</h1><div id="messages">' +
  historic +
  "</div><textarea>Private draft</textarea>" +
  tail;
const wait = async (browser, word) =>
  until(async () => (await highlighted(browser.tab)) === word, "word " + word, 10000);
const end = async (b) =>
  until(async () => !(await b.current()) && !(await highlighted(b.tab)), "end of reading", 15000);
const press = (name) => execFileSync("python3", [path.join(__dirname, "confirm-fixture.py"), name]);
async function check() {
  assert(process.env.SELAH_DISPLAY_PID, "Run with tests/virtual-display.py.");
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" });
    const empty =
      head +
      '<h1>Start a chat</h1><div id="messages"></div><textarea aria-label="Question"></textarea>' +
      tail;
    res.end(req.url === "/" || req.url.startsWith("/c/") ? empty : req.url.startsWith("/chat") ? chat : page);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const b = await launch({ headless: false });
  const { tab, worker, openPopup, current } = b;
  const rules = () => worker.evaluate(async () => (await chrome.storage.local.get("rules")).rules || {});
  const granted = () => worker.evaluate(async () => (await chrome.permissions.getAll()).origins);
  try {
    await tab.goto(origin + "/chat");
    let pop = await openPopup();
    assert(await pop.evaluate('!document.querySelector("#latest").hidden'));
    await pop.evaluate('document.getElementById("replies").click()');
    await sleep(900);
    press("deny");
    await sleep(450);
    await pop.close().catch(() => {});
    assert.deepEqual(await granted(), []);
    pop = await openPopup();
    assert(!(await pop.evaluate('document.getElementById("replies").checked')));
    await pop.evaluate('document.getElementById("replies").click()');
    await sleep(950);
    press("allow");
    await sleep(300);
    await sleep(400);
    await until(async () => (await rules())[origin]?.replies, "allow test-site replies");
    await pop.close().catch(() => {});
    pop = await openPopup();
    assert.deepEqual(await granted(), ["http://127.0.0.1/*"]);
    await pop.shot("chat-popup");
    await pop.close();
    await sleep(500);
    assert(!(await current()), "existing history should not play");
    print("Denied and granted site permission through Chrome, existing chat history stayed silent.");
    await tab.evaluate(() => {
      const messages = document.querySelector("#messages");
      messages.insertAdjacentHTML(
        "beforeend",
        '<div data-message-author-role="user">What can I see at sunrise?</div>'
      );
    });
    await sleep(400);
    assert(!(await current()), "user text must stay silent");
    await tab.evaluate(() => {
      document
        .querySelector("#messages")
        .insertAdjacentHTML(
          "beforeend",
          '<article data-turn="assistant"><div data-message-author-role="assistant" data-message-id="test" data-streaming="true">' +
            '<div class="markdown prose" id="reply">A bright morning</div><button>Copy</button></div></article>'
        );
    });
    await sleep(1400);
    assert(!(await current()), "streaming fragment must stay silent");
    await tab.evaluate(
      () => (document.querySelector("#reply").innerHTML = "<p>A bright morning begins above the hills.</p>")
    );
    await wait(b, "bright");
    const first = await current();
    assert.equal(first.voice, b.defaultVoice);
    assert.equal(first.automatic, true);
    await snap(tab, "streaming");
    await tab.evaluate(
      () =>
        (document.querySelector("#reply").innerHTML =
          "<p>A bright morning begins <b>above the hills.</b> Light fills the valley</p>")
    );
    await wait(b, "hills.");
    const after = await current();
    assert.equal(after.token, first.token);
    assert.equal(after.segment, first.segment);
    await tab.evaluate(() =>
      document.querySelector("[data-streaming]").setAttribute("data-streaming", "false")
    );
    await wait(b, "Light");
    const second = await current();
    assert.equal(second.token, first.token);
    assert.equal(second.segment, first.segment + 1);
    await wait(b, "valley");
    await end(b);
    await tab.evaluate(() => {
      document.querySelector("#messages").innerHTML = document.querySelector("#messages").innerHTML;
      document.querySelector("#reply").insertAdjacentHTML("afterend", "<button>Share</button>");
    });
    await sleep(1700);
    assert(!(await current()), "rerender must not replay a completed reply");
    print(
      "Assistant-only streaming, stable sentence, DOM replacement, unfinished tail and deduplication passed."
    );

    await tab.evaluate(() => {
      document
        .querySelector("#messages")
        .insertAdjacentHTML(
          "beforeend",
          '<div data-message-author-role="user">Another question</div>' +
            '<div data-message-author-role="assistant" data-message-id="test2" data-streaming="true">' +
            '<p id="long">Listening for a new voice in the distance.</p></div>'
        );
    });
    await wait(b, "Listening");
    await tab.keyboard.press("Escape");
    await end(b);
    await tab.evaluate(() => {
      document.getElementById("long").append(" Do not start this message again.");
      document.getElementById("long").parentElement.dataset.streaming = "false";
    });
    await sleep(1550);
    assert(!(await current()));
    const latest = await openPopup();
    await latest.click("#latest");
    await wait(b, "Listening");
    assert(!(await current()).automatic);
    await tab.keyboard.press("Escape");
    await end(b);
    print("Stop suppresses the rest of a streaming reply. Manual latest-reply replay passed.");

    await tab.goto(origin + "/c/archived");
    await sleep(2450);
    await tab.evaluate((html) => (document.querySelector("#messages").innerHTML = html), historic);
    await sleep(1600);
    assert(!(await current()), "delayed history must stay quiet");
    await tab.goto(origin + "/");
    await tab.locator("textarea").fill("What did the morning bring?");
    await tab.locator("textarea").press("Enter");
    await tab.evaluate(() => {
      history.pushState({}, "", "/c/new-conversation");
      document.querySelector("#messages").innerHTML =
        '<div data-turn="user">What did the morning bring?</div>' +
        '<article data-turn="assistant"><div data-message-author-role="assistant" data-message-id="first"><p>Daybreak brought clear skies.</p></div></article>';
    });
    await wait(b, "Daybreak");
    await tab.locator("h1").focus();
    await tab.locator("textarea").blur();
    await tab.keyboard.press("Escape");
    await end(b);
    await tab.goto(origin + "/chat");
    print("Delayed history stayed silent and the first reply after a chat address change played.");

    const both = await openPopup();
    await both.click("#pages");
    await until(async () => (await rules())[origin]?.pages, "enable page mode");
    await until(() => both.evaluate('!document.querySelector("#click").disabled'), "site toggle");
    await both.click("#click");
    await until(async () => (await rules())[origin]?.click, "enable click mode");
    await both.close();
    await tab.reload();
    await sleep(1300);
    assert(!(await current()), "reply mode must take precedence over read-page on chat sites");
    await tab.goto(origin + "/article");
    await wait(b, "Sunlight");
    assert((await current()).automatic);
    await tab.keyboard.press("Escape");
    await end(b);
    await tab.locator("button").click();
    assert(!(await current()));
    await tab.locator("#pick span").click();
    await wait(b, "Horizon");
    await tab.keyboard.press("Escape");
    await end(b);
    print("Page auto-read, per-site click, control exclusion and chat priority passed.");

    const options = await b.context.newPage();
    await options.goto(app + "/studio.html#settings");
    try {
      await options.waitForSelector('body[data-ready="true"]', { timeout: 6000 });
    } catch (e) {
      console.error(
        "Options state",
        options.url(),
        await options.locator("body").innerText({ timeout: 2000 }),
        b.errors
      );
      throw e;
    }
    await send(options, "rule", { site: origin, patch: { pages: false, click: false } });
    await options.locator(".advanced summary").click();
    await options.locator("#customURL").fill(origin + "/chat");
    await options.locator("#selector").fill(".answer-body");
    await options.locator("#addSite").click();
    await until(
      async () => (await rules())[origin]?.selector === ".answer-body",
      "saving custom assistant selector"
    );
    await tab.bringToFront();
    await tab.goto(origin + "/chat");
    await sleep(2450);
    await tab.evaluate(() => {
      document
        .querySelector("#messages")
        .insertAdjacentHTML(
          "beforeend",
          '<section class="answer-body"><p>Gentle words bring comfort.</p><pre>Unwanted code</pre><button>Share</button></section>'
        );
    });
    await wait(b, "Gentle");
    await end(b);
    await options.bringToFront();
    await send(options, "rule", { site: origin, remove: true });
    await until(async () => !(await granted()).length, "return unused site access");
    assert.deepEqual(await rules(), {});
    await options.close();
    await tab.bringToFront();
    await tab.evaluate(() =>
      document
        .querySelector("#messages")
        .insertAdjacentHTML("beforeend", '<div class="answer-body">Never read this.</div>')
    );
    await sleep(1600);
    assert(!(await current()));
    assert.deepEqual(await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts()), []);
    print("Custom reply site and revocation of site access passed.");
    await tab.goto(origin + "/article");
    await sleep(800);
    assert(!(await current()));
    await tab.mouse.click(700, 490);
    const commands = await worker.evaluate(() => chrome.commands.getAll());
    const assignment = (name) => commands.find((c) => c.name === name).shortcut;
    assert.deepEqual(["read", "pause", "stop"].map(assignment), [
      "Alt+Shift+V",
      "Alt+Shift+S",
      "Alt+Shift+Q"
    ]);
    press("shortcut");
    await wait(b, "Sunlight");
    press("pause");
    await until(async () => (await current())?.paused, "keyboard pause");
    press("pause");
    await until(async () => (await current())?.paused === false, "keyboard resume");
    press("stop");
    await end(b);
    print("All Chrome keyboard shortcuts passed after optional permissions were removed.");

    const global = await b.context.newPage();
    await global.goto(app + "/studio.html#settings");
    await global.waitForSelector('body[data-ready="true"]', { timeout: 6000 });
    await global.locator("#click").click();
    await sleep(900);
    press("allow");
    await until(async () => (await rules())["*"]?.click, "all websites permission");
    await until(
      async () =>
        (await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts()))[0]?.matches.length ===
        2,
      "both HTTP and HTTPS"
    );
    await tab.bringToFront();
    await tab.reload();
    await tab.locator("#pick span").click();
    await wait(b, "Horizon");
    await tab.keyboard.press("Escape");
    await end(b);
    const override = await openPopup();
    assert(await override.evaluate("document.getElementById('click').checked"));
    await override.click("#click");
    await until(async () => (await rules())[origin]?.click === false, "override on a single site");
    await override.close();
    await tab.reload();
    await tab.locator("#pick span").click();
    await sleep(1050);
    assert(!(await current()), "site off must win over global on");
    await global.bringToFront();
    await global.reload();
    await global.waitForSelector('body[data-ready="true"]');
    await global.locator("#siteList button").last().click();
    await until(async () => !(await rules())[origin], "removing a single-site override");
    await global.locator("#click").uncheck();
    await until(async () => !(await granted()).length, "return all websites permission");
    assert.deepEqual(await rules(), {});
    assert.deepEqual(await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts()), []);
    print("All websites, a site-specific override and returning global permissions passed.");
  } finally {
    server.close();
    await b.close();
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
