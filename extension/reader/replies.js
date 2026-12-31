/* Observe rendered assistant messages only. No chat APIs, network hooks,
   keystroke capture, credential access or synthetic clicks. */
(() => {
  const selah = (globalThis.__selahReader ||= {});
  if (selah.chat) return;
  const base = [
    '[data-message-author-role="assistant"]',
    '[data-author-role="assistant"]',
    '[data-role="assistant"]',
    '[data-role="model"]',
    '[data-message-role="assistant"]',
    '[data-testid="assistant-message"]',
    '[data-testid="bot-message"]',
    '[data-speaker="assistant"]',
    '[data-author="assistant"]',
    '[data-turn="assistant"]',
    "model-response",
    '[data-content="ai-message"]',
    ".message.assistant",
    ".assistant-message"
  ];
  const host = location.hostname;
  const matchesSite = (h) => host === h || host.endsWith("." + h);
  if (matchesSite("claude.ai")) base.push(".font-claude-response", "[data-is-streaming].font-claude-message");
  if (matchesSite("gemini.google.com")) base.push("message-content.model-response-text");
  if (matchesSite("copilot.microsoft.com"))
    base.push('[data-testid="ai-message"]', '[data-content="ai-message"]');
  if (matchesSite("perplexity.ai")) base.push('[data-testid="answer"]', ".prose.answer");
  if (matchesSite("grok.com") || matchesSite("x.com"))
    base.push(".message-bubble:not(.bg-surface-l1) .response-content-markdown");
  if (matchesSite("deepseek.com")) base.push(".ds-message .ds-markdown");
  const users = [
    '[data-message-author-role="user"]',
    '[data-author-role="user"]',
    '[data-role="user"]',
    '[data-turn="user"]',
    '[data-message-role="user"]',
    '[data-testid="user-message"]',
    '[data-author="user"]',
    "user-query",
    '[data-content="user-message"]'
  ].join(",");
  const typing =
    '[data-streaming="true"],[data-is-streaming="true"],[aria-busy="true"],.result-streaming,.streaming';
  const stops =
    'button[data-testid="stop-button"],button[data-testid="stop-response"],button[aria-label*="Stop generating" i],button[aria-label*="Stop response" i]';

  function recognized(custom) {
    return (
      !!custom ||
      [
        "chatgpt.com",
        "chat.openai.com",
        "claude.ai",
        "gemini.google.com",
        "grok.com",
        "copilot.microsoft.com",
        "chat.deepseek.com",
        "chat.mistral.ai",
        "perplexity.ai"
      ].some(matchesSite) ||
      !!document.querySelector(users) ||
      !!nodes(custom).length
    );
  }
  const selector = (custom) => custom?.trim() || base.join(",");
  function nodes(custom) {
    try {
      // If both an enclosing turn and its message match, prefer the text
      // container. Avoid the author label, reaction buttons and navigation.
      const query = selector(custom);
      return Array.from(document.querySelectorAll(query)).filter(
        (el) => !el.closest(users) && !el.querySelector(query) && selah.text.visible(el)
      );
    } catch {
      return [];
    }
  }
  function closest(el, custom) {
    try {
      return el?.closest(selector(custom));
    } catch {
      return null;
    }
  }
  function words(el, prefs) {
    const areas = el.querySelectorAll(
      "[data-message-content],.markdown.prose,.markdown-body,.model-response-text"
    );
    const area = areas.length === 1 ? areas[0] : el;
    return selah.text.collect(area, { skipCode: prefs.skipCode, prefs });
  }
  function snapshot(custom) {
    const all = nodes(custom);
    const root = all.at(-1);
    if (!root) return null;
    const turn = root.closest("[data-message-id],[data-turn-id],article[data-testid]") || root;
    const id =
      turn.getAttribute("data-message-id") ||
      turn.getAttribute("data-turn-id") ||
      turn.getAttribute("data-testid") ||
      root.id;
    const nextUser = document.querySelectorAll(users);
    const after =
      nextUser.length &&
      root.compareDocumentPosition(nextUser[nextUser.length - 1]) & Node.DOCUMENT_POSITION_FOLLOWING;
    return {
      root,
      id,
      count: all.length,
      after,
      text: (root.innerText || "").trim(),
      path: location.pathname
    };
  }
  function live(root) {
    return !!(
      root.closest(typing) ||
      root.querySelector(typing) ||
      Array.from(document.querySelectorAll(stops)).some(selah.text.visible)
    );
  }
  function stablePrefix(list, done) {
    if (done) return list.length;
    for (let i = list.length - 1; i >= 0; i--) {
      if (selah.text.sentenceEnd(list[i]) || (list[i].break && i + 1 < list.length)) return i + 1;
    }
    return 0;
  }
  function placeholder(text) {
    return (
      !text ||
      /^(thinking|generating|loading|searching|working|reasoning|analyzing|typing)(…|\.{0,3})$/i.test(
        text.trim()
      )
    );
  }

  // A topic stores progress in word offsets. It survives complete replacements
  // of the streaming message DOM without replaying a previously spoken prefix.
  function observe(custom, prefs, deliver, onLeave) {
    let previous = snapshot(custom);
    let due = Infinity,
      repaint = 0;
    let topic = null,
      timer = 0,
      lastChange = 0,
      disposed = false;
    let path = location.pathname,
      settled = performance.now() > 2200 ? 0 : 2200;
    let submitted = 0;
    const mark = () => {
      submitted = performance.now() + 45000;
    };
    function submit(event) {
      if (!event.isTrusted) return;
      if (
        event.type === "submit" ||
        (event.type === "keydown" &&
          event.key === "Enter" &&
          !event.shiftKey &&
          event.target.closest("textarea,[contenteditable=true],[role=textbox]")) ||
        (event.type === "click" &&
          event.target.closest('button[type="submit"],[data-testid*="send"],button[aria-label*="send" i]'))
      )
        mark();
    }
    const schedule = (wait = 145, force = false) => {
      if (disposed) return;
      if (timer && !force && performance.now() + wait >= due) return;
      due = performance.now() + wait;
      clearTimeout(timer);
      timer = setTimeout(scan, wait);
    };
    function scan() {
      timer = 0;
      if (disposed) return;
      const now = performance.now();
      const latest = snapshot(custom);
      const old = previous;
      if (path !== location.pathname) {
        // Loading another thread can mount dozens of old replies at once.
        const newConversation =
          /^\/(?:c|chat|conversation|app)\//.test(location.pathname) &&
          (path === "/" || path === "/new" || path === "/app") &&
          (topic || submitted > now || live(document.body));
        if (!newConversation) {
          onLeave();
          topic = null;
          previous = latest;
          path = location.pathname;
          settled = now + 1600;
          return;
        }
        path = location.pathname;
      }
      if (!latest) return;
      if (latest.after) {
        // A new question can appear while the previous answer is still the
        // last assistant node. Do not announce the old answer as a new one.
        previous = latest;
        return;
      }
      const streaming = live(latest.root);
      const changed = latest.text !== old?.text;
      const added = !old || latest.count > old.count;
      const replaced = old && latest.id && old.id && latest.id !== old.id;
      const same = old && old.count === latest.count && !replaced;
      const newTurn =
        added ||
        replaced ||
        (old?.after && changed) ||
        (!topic && same && changed && (placeholder(old.text) || streaming || submitted > now));
      const continuation =
        topic &&
        !added &&
        !replaced &&
        !old?.after &&
        (latest.root === topic.root ||
          same ||
          (latest.id && latest.id === topic.id) ||
          latest.text.startsWith(topic.text));
      previous = latest;

      // After slow hydration or a thread switch, a batch of historical
      // turns can arrive long after document_idle. Treat it as a baseline.
      if (
        !streaming &&
        submitted <= now &&
        !topic &&
        (now < settled || (!old && (latest.count > 1 || /^\/(?:c|chat|conversation|app)\//.test(path))))
      )
        return;
      if (newTurn && !(continuation && topic?.root === latest.root && !added)) {
        if (!added && changed === false && old?.text) return;
        topic = {
          root: latest.root,
          id: latest.id,
          muted: false,
          consumed: 0,
          text: "",
          available: 0,
          done: false
        };
        submitted = 0;
        lastChange = now;
      } else if (!continuation) return;
      if (!topic || topic.muted) return;
      if (topic.text !== latest.text) lastChange = now;
      topic.root = latest.root;
      topic.text = latest.text;
      if (placeholder(topic.text)) return;
      const quiet = now - lastChange;
      const done = quiet >= (streaming ? 18000 : 1150);
      if (!done) schedule(streaming ? 480 : Math.max(60, 1160 - quiet));
      if (document.hidden) return;
      const list = words(topic.root, prefs());
      const limit = stablePrefix(list, done);
      if (!limit && !done) return;
      const rebound = !!topic.first && !topic.first.isConnected;
      if (topic.available === limit && topic.done === done && !rebound && !changed) return;
      topic.first = list[0]?.node;
      topic.available = limit;
      topic.done = done;
      deliver(topic, list, limit, done);
    }

    const observer = new MutationObserver((changes) => {
      if (disposed || changes.every((c) => c.target.closest?.("[data-selah-reader]"))) return;
      // If a framework has unmounted the active text, remap on the next
      // paint. Do not wait for the stream debounce or restart the clip.
      if (topic?.first && !topic.first.isConnected && !topic.muted && !document.hidden) {
        if (!repaint)
          repaint = requestAnimationFrame(() => {
            repaint = 0;
            clearTimeout(timer);
            scan();
          });
      } else schedule();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        "data-message-author-role",
        "data-streaming",
        "aria-busy",
        "data-is-streaming",
        "data-role",
        "data-turn"
      ]
    });
    const visible = () => {
      if (!document.hidden) schedule(10, true);
    };
    document.addEventListener("visibilitychange", visible);
    for (const type of ["submit", "keydown", "click"]) document.addEventListener(type, submit, true);
    return () => {
      disposed = true;
      clearTimeout(timer);
      observer.disconnect();
      cancelAnimationFrame(repaint);
      document.removeEventListener("visibilitychange", visible);
      for (const type of ["submit", "keydown", "click"]) document.removeEventListener(type, submit, true);
    };
  }
  selah.chat = { nodes, closest, words, observe, stablePrefix, recognized };
})();
