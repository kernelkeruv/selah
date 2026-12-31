(() => {
  const selah = globalThis.__selahReader;
  if (selah.running) return;
  selah.running = true;
  const { text, chat, dock } = selah;
  let prefs,
    rule,
    reading,
    unwatch,
    autoTimer,
    choosing = false,
    lastPlayer = "bar",
    disposed = false;
  let typingTimer = 0,
    generation = 0;
  const queue = new Map();
  const events = new AbortController();
  const topFrame = window === window.top;
  const rates = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5];

  async function call(type, fields = {}) {
    if (!chrome.runtime?.id) {
      destroy();
      throw new Error("Reload this page to reconnect the extension.");
    }
    const response = await chrome.runtime.sendMessage({ to: "worker", type, ...fields });
    if (!response?.ok) throw new Error(response?.error || "The reader disconnected.");
    return response.value;
  }
  const quiet = (promise) => promise.catch(() => {});
  const status = () =>
    reading
      ? {
          status: reading.paused
            ? "paused"
            : reading.waiting
              ? "waiting"
              : reading.busy
                ? "preparing"
                : "playing",
          current: reading.index + 1,
          player: prefs.player,
          block: (reading.words[reading.index]?.block?.id ?? 0) + 1,
          total: reading.words.length,
          voice: reading.voice,
          mode: reading.mode
        }
      : { status: choosing ? "picking" : "idle" };

  function stop({ notify = true, mute = true, clearQueue = true } = {}) {
    choosing = false;
    clearTimeout(typingTimer);
    const prev = reading;
    clearTimeout(prev?.gap);
    reading = null;
    dock.remove();
    if (clearQueue) {
      for (const topic of queue.keys()) topic.muted = true;
      queue.clear();
    }
    if (!prev) return;
    if (mute && prev.stream) prev.stream.muted = true;
    if (
      prev.selection &&
      getSelection()?.isCollapsed &&
      prev.selection.startContainer.isConnected &&
      prev.selection.endContainer.isConnected &&
      !prev.selection.collapsed
    )
      getSelection().addRange(prev.selection);
    if (notify) quiet(call("release", { token: prev.token }));
  }
  function fail(error, state) {
    if (disposed || (state && reading !== state)) return;
    stop();
    dock.notice(error.message || String(error));
  }
  function paint(state, force = false) {
    if (reading !== state) return;
    const w = state.words[state.index];
    if (!w?.node.isConnected || !w?.last.isConnected) {
      if (!state.stream) {
        stop();
        return;
      }
      dock.clearHighlight();
      return;
    }
    dock.paint(state, force);
  }
  function finish(state) {
    if (reading !== state) return;
    const truncated = state.words.truncated;
    stop({ mute: false, clearQueue: false });
    if (truncated) dock.notice("Reached the page limit. Select the next section to continue.");
    const next = queue.entries().next().value;
    if (next) {
      queue.delete(next[0]);
      deliver(next[0], ...next[1]);
    }
  }
  async function play(state, from) {
    if (reading !== state) return;
    if (from >= state.limit) {
      if (state.stream && !state.done) {
        state.waiting = true;
        state.busy = false;
        state.cursor = from;
        state.chunk = null;
        paint(state);
        // Do not hold a player forever if a site never clears a busy marker.
        clearTimeout(typingTimer);
        typingTimer = setTimeout(() => {
          if (reading === state && state.waiting) finish(state);
        }, 30000);
      } else finish(state);
      return;
    }
    clearTimeout(typingTimer);
    clearTimeout(state.gap);
    state.gapNext = undefined;
    state.waiting = false;
    state.busy = true;
    state.audible = false;
    const part = (state.chunk = text.chunk(state.words, from, state.limit));
    const next = part.end < state.limit ? text.chunk(state.words, part.end, state.limit).values : null;
    state.index = from;
    const segment = ++state.segment;
    paint(state, true);
    if (reading !== state) return;
    try {
      const result = await call("segment", {
        token: state.token,
        segment,
        words: part.values,
        next,
        lang: document.documentElement.lang || navigator.language
      });
      if (reading !== state || state.segment !== segment) return;
      if (result?.stale) {
        stop({ notify: false });
        return;
      }
      state.busy = false;
      paint(state);
    } catch (error) {
      fail(error, state);
    }
  }
  async function start(words, index = 0, options = {}) {
    if (disposed || !words?.[index])
      return { error: "No readable words here. Try selecting a visible passage." };
    stop({ mute: !options.stream || reading?.stream !== options.stream, clearQueue: !options.stream });
    const state = (reading = {
      words,
      index,
      prefs,
      token: crypto.randomUUID(),
      mode: "manual",
      segment: 0,
      busy: true,
      audible: false,
      limit: words.length,
      done: true,
      paused: false,
      ...options
    });
    if (state.selection) getSelection()?.removeAllRanges();
    dock.show(action, state.announcement);
    paint(state, true);
    try {
      const result = await call("claim", { token: state.token, mode: state.mode });
      if (state !== reading) {
        quiet(call("release", { token: state.token }));
        return status();
      }
      if (result.declined) {
        stop({ notify: false });
        return status();
      }
      state.voice = result.voice;
      if (state.paused) await call("pause", { token: state.token });
      play(state, index);
      return status();
    } catch (error) {
      fail(error, state);
      return { error: error.message };
    }
  }
  function seek(state, index) {
    if (index < 0 || index >= state.limit) return;
    if (state.announcement) return;
    const selection = state.selection;
    state.selection = null;
    return start(state.words, index, {
      mode: state.mode,
      paused: state.paused,
      selection,
      stream: state.stream,
      limit: state.limit,
      done: state.done
    });
  }
  function previous(state) {
    let from = state.chunk?.from ?? state.index;
    if (state.index > from + 2) return from;
    if (!from) return 0;
    --from;
    const bound = Math.max(0, from - 27);
    while (from > bound && !state.words[from - 1].break && !text.sentenceEnd(state.words[from - 1])) --from;
    return from;
  }
  async function action(name, position) {
    const state = reading;
    if (name === "stop") {
      access.leave();
      stop();
      return status();
    }
    if (!state) return status();
    try {
      if (name === "appearance" || name === "toggle-player") {
        if (prefs.player !== "hidden") lastPlayer = prefs.player;
        const patch =
          name === "appearance" ? position : { player: prefs.player === "hidden" ? lastPlayer : "hidden" };
        return await call("appearance", { token: state.token, patch });
      }
      if (name === "back-block" || name === "next-block") {
        const block = state.words[state.index]?.block;
        if (!block) return;
        const prev = state.words[block.start - 1]?.block;
        const at = name === "back-block" ? (prev?.start ?? 0) : block.end;
        if (at < state.limit) return seek(state, at);
        return;
      }
      if (name === "seek") return seek(state, position);
      if (name === "previous") return seek(state, previous(state));
      if (name === "next") {
        const at = state.chunk?.end ?? state.limit;
        if (at < state.limit) return seek(state, at);
        stop();
      }
      if (name === "rate") {
        const rate = rates.find((n) => n > prefs.rate) || rates[0];
        await call("rate", { token: state.token, rate });
      }
      if (name === "pause") {
        state.paused = !state.paused;
        paint(state);
        const result = await call(state.paused ? "pause" : "resume", { token: state.token });
        if (state !== reading) return status();
        if (state.gapNext !== undefined) {
          clearTimeout(state.gap);
          if (!state.paused) play(state, state.gapNext);
          return;
        }
        if (result.stale && state.voice) stop({ notify: false });
        else if (!state.paused && result.absent && !state.busy && !state.waiting)
          return seek(state, state.index);
      }
    } catch (error) {
      fail(error, state);
    }
    return status();
  }
  function clock(message) {
    const state = reading;
    if (!state || state.token !== message.token || state.segment !== message.segment || !state.chunk) return;
    if (message.action === "error") {
      fail(Error(message.error), state);
      return;
    }
    if (message.action === "end") {
      const next = state.chunk.end;
      if (state.stream) state.stream.consumed = next;
      const last = state.words[next - 1];
      if (next < state.limit && last?.break && prefs.paragraphPause > 0) {
        state.gapNext = next;
        const scale = last.block?.kind === "cell" ? 0.33 : 1;
        state.gap = setTimeout(() => {
          if (reading === state && !state.paused) play(state, next);
        }, prefs.paragraphPause * scale);
      } else play(state, next);
      return;
    }
    if (message.action === "word") {
      state.index = Math.min(state.chunk.end - 1, state.chunk.from + message.index);
      state.audible = true;
      state.busy = false;
      paint(state);
    }
  }
  function deliver(topic, words, limit, done) {
    if (disposed || topic.muted || !rule.replies) return;
    const state = reading;
    if (state && state.stream !== topic) {
      if (state.mode !== "pages") {
        if (queue.size >= 6 && !queue.has(topic)) return;
        queue.set(topic, [words, limit, done]);
        return;
      }
      stop();
    }
    if (!reading) {
      if (limit <= topic.consumed || choosing) return;
      void start(words, topic.consumed, { mode: "replies", stream: topic, limit, done });
      return;
    }
    // If the provider briefly clears a message during render, wait for a
    // stable replacement. Do not play an old offset over unrelated text.
    if (words.length <= state.index || !words.length) {
      if (done) finish(state);
      return;
    }
    const base = state.chunk?.from ?? state.cursor ?? 0;
    if (
      state.words[base] &&
      words[base] &&
      state.words[base].text !== words[base].text &&
      base > 0 &&
      state.words[base - 1]?.text !== words[base - 1]?.text
    ) {
      stop();
      return;
    }
    state.words = words;
    state.limit = limit;
    state.done = done;
    if (state.waiting && (state.cursor < limit || done)) play(state, state.cursor);
    else paint(state, true);
  }
  function pick(paragraph = false) {
    stop();
    choosing = paragraph ? "paragraph" : "word";
    dock.notice(
      paragraph
        ? "Click a paragraph to read it once. Esc cancels."
        : "Click a word to start reading. Press Esc to cancel.",
      () => {
        choosing = false;
      },
      0
    );
    return status();
  }
  function clicked(event) {
    if (
      disposed ||
      !event.isTrusted ||
      !prefs ||
      event.button !== 0 ||
      event.detail !== 1 ||
      event.defaultPrevented ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      dock.contains(event) ||
      text.interactive(event) ||
      getSelection()?.isCollapsed === false
    )
      return;
    if (!choosing && !rule.click && (!reading || reading.announcement)) return;
    const reply = chat.closest(event.target, rule.selector);
    const found = text.clickWords(
      event,
      choosing === "paragraph"
        ? { ...prefs, headings: true, lists: true, figures: true, tables: true, skipClutter: false }
        : prefs,
      reply
    );
    if (!found) return;
    if (choosing === "paragraph") {
      const original = found.words[found.index].block;
      const part = found.words.slice(original.start, original.end);
      const block = { ...original, start: 0, end: part.length, id: 0 };
      for (const word of part) word.block = block;
      part.sections = [block];
      void start(part, 0, { mode: "paragraph" });
    } else void start(found.words, found.index, { mode: "click" });
  }
  function keyboard(event) {
    if (
      !event.isTrusted ||
      event.repeat ||
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      text.interactive(event) ||
      dock.contains(event)
    )
      return;
    if (reading && !reading.announcement && (event.key === "[" || event.key === "]")) {
      event.preventDefault();
      void action(event.key === "[" ? "back-block" : "next-block");
      return;
    }
    if (event.key === "Escape" && (reading || choosing)) {
      stop();
      event.preventDefault();
    } else if (event.key === " " && reading && !reading.announcement) {
      event.preventDefault();
      void action("pause");
    }
  }
  const access = selah.screen.connect({
    signal: events.signal,
    busy: () => (reading ? (reading.announcement ? "announcement" : "reading") : null),
    speak(message, node, mode) {
      if (disposed || choosing || !prefs || document.hidden || !node?.isConnected) return;
      const words = message
        .trim()
        .split(/\s+/u)
        .filter(Boolean)
        .map((value) => ({ text: value, node, last: node, virtual: true }));
      if (words.length) void start(words, 0, { mode, announcement: true });
    }
  });
  function read(mode, detail) {
    if (mode === "browse") {
      access.toggle();
      return status();
    }
    if (mode === "focus") {
      access.focusHere();
      return status();
    }
    if (mode === "summary") {
      const result = selah.outline.review(prefs, detail);
      if (result.words) return start(result.words, result.at, { mode: "page" });
      return result;
    }
    const range = text.selectRange();
    if (mode === "pick" || mode === "paragraph") return pick(mode === "paragraph");
    if (mode === "reply") {
      const latest = chat.nodes(rule.selector).at(-1);
      if (!latest)
        return { error: "No assistant reply found. Select the reply text or set a reply selector in Selah." };
      return start(chat.words(latest, prefs), 0, { mode: "reply" });
    }
    if (mode === "selection" || (mode === "read" && range)) {
      if (!range) return { error: "Select some visible page text first." };
      return start(text.selection(range), 0, { mode: "selection", selection: range });
    }
    if (["read", "page"].includes(mode)) return start(selah.outline.page(prefs), 0, { mode: "page" });
    return action(mode);
  }

  let autoPending = false;
  function autoPage(attempt = 0) {
    clearTimeout(autoTimer);
    autoPending = false;
    if (!rule.pages || disposed || !topFrame || reading || choosing) return;
    if (document.hidden) {
      autoPending = true;
      return;
    }
    // Never read an entire existing conversation when reply mode is on.
    if (rule.replies && chat.recognized(rule.selector)) return;
    const words = selah.outline.page(prefs);
    if (!words.length && attempt < 6) autoTimer = setTimeout(() => autoPage(attempt + 1), 650);
    else if (words.length) void start(words, 0, { mode: "pages" });
  }
  async function configure(initial = false) {
    const serial = ++generation;
    const result = await call("config");
    if (disposed || serial !== generation) return;
    const old = rule;
    if (prefs?.player && prefs.player !== "hidden") lastPlayer = prefs.player;
    prefs = result.prefs;
    rule = result.rule;
    access.configure(rule.screen);
    if (old?.screen && !rule.screen) {
      access.leave();
      if (reading?.mode === "screen") stop();
    }
    if (topFrame && (!old || old.replies !== rule.replies || old.selector !== rule.selector)) {
      unwatch?.();
      queue.clear();
      unwatch = rule.replies
        ? chat.observe(
            rule.selector,
            () => prefs,
            deliver,
            () => {
              queue.clear();
              if (reading?.stream) stop();
            }
          )
        : null;
    }
    if (
      reading &&
      ((reading.mode === "pages" && !rule.pages) ||
        (reading.mode === "replies" && (!rule.replies || old?.selector !== rule.selector)))
    )
      stop();
    if (reading) {
      const changed =
        reading.prefs.voice !== prefs.voice ||
        reading.prefs.device !== prefs.device ||
        (reading.voice === "device" &&
          (reading.prefs.rate !== prefs.rate || reading.prefs.volume !== prefs.volume));
      reading.prefs = prefs;
      if (changed) {
        if (reading.paused || reading.announcement) stop();
        else seek(reading, reading.index);
      } else paint(reading, true);
    }
    if (initial && topFrame && rule.pages) autoTimer = setTimeout(() => autoPage(), 650);
  }
  function destroy() {
    if (disposed) return;
    disposed = true;
    clearTimeout(autoTimer);
    unwatch?.();
    events.abort();
    stop({ notify: !!chrome.runtime?.id });
    try {
      chrome.runtime.onMessage.removeListener(message);
    } catch {}
    selah.running = false;
  }
  async function handle(msg) {
    if (msg.type === "release") {
      if (reading?.token === msg.token) stop({ notify: false });
      return;
    }
    if (msg.type === "clock") {
      clock(msg);
      return;
    }
    if (msg.type === "reload") {
      quiet(configure());
      return;
    }
    await boot;
    if (msg.type === "status") return status();
    if (msg.type === "inspect")
      return { selection: !!text.selectRange(), hasReply: !!chat.nodes(rule.selector).length, ...status() };
    if (msg.type === "command") return read(msg.action, msg.detail);
  }
  function message(msg, sender, reply) {
    if (msg?.to !== "reader" || sender.id !== chrome.runtime.id) return;
    handle(msg)
      .then(reply)
      .catch((error) => reply({ error: error.message }));
    return true;
  }
  const boot = configure(true);
  boot.catch(() => destroy());
  chrome.runtime.onMessage.addListener(message);
  document.addEventListener("click", clicked, { capture: true, signal: events.signal });
  document.addEventListener("keydown", keyboard, { signal: events.signal });
  document.addEventListener(
    "keydown",
    (event) => {
      if (
        !reading ||
        event.defaultPrevented ||
        !event.isTrusted ||
        event.repeat ||
        event.isComposing ||
        event.metaKey ||
        event.ctrlKey
      )
        return;
      if (event.altKey && event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        void action("toggle-player");
      }
    },
    { capture: true, signal: events.signal }
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      if (autoPending && !document.hidden) autoPage();
    },
    { signal: events.signal }
  );
  window.addEventListener(
    "pagehide",
    (event) => {
      if (!event.persisted) destroy();
      else stop();
    },
    { signal: events.signal }
  );
})();
