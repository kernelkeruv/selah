(() => {
  const selah = (globalThis.__selahReader ||= {});
  if (selah.dock) return;
  const name = "selahspoken" + crypto.randomUUID().replaceAll("-", "");
  const tintName = "selahparagraph" + crypto.randomUUID().replaceAll("-", "");
  let marked = null;
  const sheet = new CSSStyleSheet();
  const label = {
    study: "Study voice",
    neutral: "English narrator",
    system: "System voice",
    personal: "My voice",
    device: "Device voice"
  };
  const paths = {
    book: "M2 10q5 0 10 4 5-4 10-4v7q-5 0-10 4-5-4-10-4zM12 2v8M8 6h8M12 15v5",
    previous: "M5 5v14M19 5 8 12l11 7Z",
    next: "M19 5v14M5 5l11 7-11 7Z",
    pause: "M6 5h4v14H6zm8 0h4v14h-4z",
    resume: "M7 4v16l13-8Z",
    stop: "m6 6 12 12M6 18 18 6",
    contract: "M4 12h16",
    expand: "M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6",
    standard: "M4 5h16v14H4ZM4 14h16",
    hide: "M2 2l20 20M6 6Q3 8 1 12Q6 20 14 18M10 5Q18 4 23 12L19 16M10 10a3 3 0 004 4",
    move: "m6 9 6-6 6 6M12 3v18m-6-6 6 6 6-6"
  };
  const css = [
    ":host{all:initial!important;position:fixed!important;inset:auto 12px 18px!important;display:block!important;z-index:2147483647!important;max-width:590px!important;margin:0 auto!important;pointer-events:none!important;direction:ltr!important;text-align:left!important;color-scheme:dark!important}",
    ":host([data-top]){inset:18px 12px auto!important}",
    "*{box-sizing:border-box;font:inherit} [hidden]{display:none!important}",
    ".panel{position:relative;pointer-events:auto;background:#113737;color:#faf9fe;border:1px solid #98baaa65;box-shadow:0 12px 36px #071e2140,0 2px 6px #071b1e26;border-radius:17px;font:14px/1.35 system-ui,sans-serif;padding:10px 13px 13px;overflow:hidden}",
    ".row,button,.caption{display:flex;align-items:center;gap:5px}.row{gap:4px}.brand{color:#f2cf92;margin:0 6px 0 2px}",
    ".status{min-width:0;flex:1;margin-right:6px}.status>*{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    "strong{font-weight:600;font-size:13px}small{font-size:11px;color:#cdc8ed;font-variant-numeric:tabular-nums;margin-top:2px}",
    "svg{display:block;flex:none;width:19px;height:19px;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;fill:none}.brand svg{width:27px;height:27px;stroke-width:1.55}",
    "button{appearance:none;background:none;border:none;border-radius:9px;color:#f9f8ec;justify-content:center;min-width:32px;height:34px;cursor:pointer;padding:4px 5px;line-height:1.2}",
    "button:hover{background:#ffffff24}button:focus-visible{outline:2px solid #83d4f9;outline-offset:1px}.toggle{width:37px;height:37px;background:#f3d397;color:#241f4a;border-radius:50%}.toggle:hover{background:#ffe2ab}.toggle svg{fill:currentColor}.rate{font-size:13px;font-weight:600;color:#f4d396;min-width:45px}",
    ".move,.stop{color:#e3e0fc}.move svg{width:16px}.stop{margin-left:1px}",
    ".caption{gap:0;justify-content:center;overflow:hidden;flex-wrap:wrap;max-height:78px;padding:3px 0 0;margin-top:7px;border-top:1px solid #ffffff20}",
    '.caption button{font:17px/1.5 "Noto Serif",Georgia,serif;max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;display:block;height:auto;min-width:0;border-radius:4px;padding:0 4px;margin:3px 0 0}',
    ".caption .on{background:var(--word);color:var(--ink)}.strip{position:absolute;bottom:0;left:0;right:0;height:3px;background:#ffffff1f}.progress{height:100%;background:var(--word);min-width:3px;transition:width .12s linear}",
    ".message{display:flex;align-items:center;gap:13px;line-height:1.5;font-size:14px;padding:10px 14px}.message span{flex:1}",
    "@media(max-width:490px){:host{inset:auto 5px 8px!important}.brand,.move{display:none}.row{gap:1px}.panel{padding:9px}.rate{min-width:34px;font-size:12px}button{min-width:28px}.caption button{font-size:15px}strong{font-size:12px}}",
    "@media(max-width:315px){.previous,.next,.rate{display:none}}",
    "@media(prefers-reduced-motion:reduce){.progress{transition:none}}"
  ].join("\n");
  let host,
    shadow,
    refs,
    timeout,
    scope,
    background,
    group = -1;
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function icon(key) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", paths[key]);
    svg.append(path);
    return svg;
  }
  function button(key, title, action) {
    const b = node("button", key);
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", title);
    if (paths[key]) b.append(icon(key));
    b.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      event.stopPropagation();
      action();
    });
    return b;
  }
  function mount() {
    clearTimeout(timeout);
    host?.remove();
    host = node("div");
    host.setAttribute("data-selah-reader", "");
    host.setAttribute("translate", "no");
    shadow = host.attachShadow({ mode: "closed" });
    const style = new CSSStyleSheet();
    style.replaceSync(css + "\n" + selah.view.css);
    shadow.adoptedStyleSheets = [style];
    document.documentElement.append(host);
    refs = null;
    group = -1;
    return host;
  }
  function clearHighlight() {
    CSS.highlights.delete(name);
    CSS.highlights.delete(tintName);
    marked = null;
    if (scope) {
      scope.adoptedStyleSheets = scope.adoptedStyleSheets.filter((s) => s !== sheet);
      scope = null;
    }
  }
  function remove() {
    clearTimeout(timeout);
    clearHighlight();
    host?.remove();
    host = shadow = refs = null;
    group = -1;
  }
  function notice(text, onDone, delay = 5700) {
    mount();
    const panel = node("div", "panel message");
    panel.setAttribute("role", "status");
    const brand = node("div", "brand");
    brand.append(icon("book"));
    panel.append(
      brand,
      node("span", "", text),
      button("stop", "Dismiss", () => {
        remove();
        onDone?.();
      })
    );
    shadow.append(panel);
    if (delay)
      timeout = setTimeout(() => {
        remove();
        onDone?.();
      }, delay);
  }
  function show(action, announcement = false) {
    mount();
    if (announcement) {
      // An announcement must never add another tab stop to a page.
      host.inert = true;
      host.setAttribute("aria-hidden", "true");
      const panel = node("div", "panel caption");
      panel.style.pointerEvents = "none";
      panel.style.flexWrap = "wrap";
      panel.style.gap = "0.35em";
      panel.style.margin = "0";
      panel.style.padding = "12px 16px";
      shadow.append(panel);
      refs = { panel };
      return;
    }
    const panel = node("div", "panel");
    panel.setAttribute("role", "group");
    panel.setAttribute("aria-label", "Selah");
    const row = node("div", "row"),
      info = node("div", "status"),
      brand = node("div", "brand");
    const title = node("strong"),
      count = node("small"),
      caption = node("div", "caption");
    const progress = node("div", "progress"),
      strip = node("div", "strip");
    const toggle = button("toggle", "Pause", () => action("pause"));
    const rate = button("rate", "Change reading speed", () => action("rate"));
    brand.append(icon("book"));
    info.append(title, count);
    row.append(
      brand,
      info,
      button("previous", "Previous phrase", () => action("previous")),
      toggle,
      button("next", "Next phrase", () => action("next")),
      rate,
      button("move", "Move player to the opposite edge", () =>
        action("appearance", { placement: host.hasAttribute("data-top") ? "bottom" : "top" })
      ),
      button("stop", "Stop reading", () => action("stop"))
    );
    strip.append(progress);
    panel.append(row, caption, strip);
    shadow.append(panel);
    refs = { panel, title, count, caption, progress, rate, toggle, action };
    selah.view.attach(refs, { host, node, button, icon });
  }
  function ink(colour) {
    const [r, g, b] = colour
      .slice(1)
      .match(/../g)
      .map((hex) => parseInt(hex, 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#051511" : "#fff";
  }
  function paint(state, force = false) {
    if (!refs) return;
    const { prefs, index, words } = state;
    const word = words[index];
    const colour = prefs.colour,
      textColour = ink(colour);
    if (word.virtual) {
      refs.panel.hidden = !prefs.captions || prefs.player === "hidden";
      const block = Math.floor(index / 6) * 6;
      if (force || group !== block) {
        group = block;
        refs.panel.replaceChildren(
          ...words.slice(block, block + 6).map((w) => node("span", "", w.text.slice(0, 80)))
        );
        const rect = word.node.getBoundingClientRect();
        host.toggleAttribute("data-top", rect.top > innerHeight - 110 && rect.height < innerHeight / 2);
      }
      for (const [i, token] of [...refs.panel.children].entries()) {
        const on = i + block === index && state.audible;
        token.style.background = on ? colour : "transparent";
        token.style.color = on ? textColour : "inherit";
        token.style.padding = "0 2px";
        token.style.borderRadius = "4px";
      }
      return;
    }
    refs.layout(state);
    if (colour !== background) {
      background = colour;
      sheet.replaceSync(
        "::highlight(" +
          name +
          "){background-color:" +
          colour +
          "!important;color:" +
          textColour +
          "!important;text-shadow:none!important;text-decoration:none!important}::highlight(" +
          tintName +
          "){background-color:" +
          colour +
          "3d!important}"
      );
    }
    refs.panel.style.setProperty("--word", colour);
    refs.panel.style.setProperty("--ink", textColour);
    refs.progress.style.width = (100 * (index + 1)) / Math.max(words.length, 1) + "%";
    refs.count.textContent =
      (state.paused ? "Paused · " : state.waiting ? "Waiting · " : state.busy ? "Preparing · " : "") +
      (index + 1).toLocaleString() +
      " / " +
      words.length.toLocaleString() +
      (state.stream && !state.done ? "…" : "");
    refs.title.textContent = (label[state.voice] || "Selah") + (state.stream ? " · Reply" : "");
    refs.rate.textContent = prefs.rate + "×";
    const title = state.paused ? "Resume" : "Pause";
    if (refs.toggle.dataset.title !== title) {
      refs.toggle.dataset.title = title;
      refs.toggle.title = title;
      refs.toggle.setAttribute("aria-label", title);
      refs.toggle.replaceChildren(icon(state.paused ? "resume" : "pause"));
    }
    refs.caption.hidden = !prefs.captions || prefs.player !== "bar";
    if (!refs.caption.hidden) {
      const span = prefs.textSize >= 29 ? 3 : prefs.textSize > 22 ? 4 : 6;
      const start = index - ((index - (word.block?.start ?? 0)) % span);
      if (force || start !== group) {
        group = start;
        refs.caption.replaceChildren();
        for (let i = start; i < Math.min(start + span, word.block?.end ?? words.length, words.length); i++) {
          const b = button("word", "Read from " + words[i].text.slice(0, 75), () => refs.action("seek", i));
          b.textContent = words[i].text.slice(0, 100);
          refs.caption.append(b);
        }
      }
      for (const [n, b] of [...refs.caption.children].entries()) {
        b.classList.toggle("on", state.audible !== false && n === index - start);
        if (n === index - start && refs.caption.scrollHeight > refs.caption.clientHeight) {
          const rc = refs.caption.getBoundingClientRect(),
            rb = b.getBoundingClientRect();
          if (rb.bottom > rc.bottom || rb.top < rc.top) refs.caption.scrollTop += rb.top - rc.top;
        }
      }
    }
    if (state.audible === false) {
      clearHighlight();
      return;
    }
    const range = selah.text.rangeOf(word);
    if (!range) {
      clearHighlight();
      return;
    }
    const root = word.node.getRootNode();
    if (scope !== root) {
      clearHighlight();
      scope = root;
      scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet];
    }
    if (prefs.shade && word.block && marked !== word.block) {
      const block = word.block;
      const backdrop = new Highlight();
      let previous = null;
      backdrop.priority = -1;
      for (let i = block.start; i < Math.min(block.end, block.start + 1500); i++) {
        const part = selah.text.rangeOf(words[i]);
        if (!part) continue;

        if (
          previous &&
          previous.endContainer === part.startContainer &&
          /^\s*$/.test(part.startContainer.data.slice(previous.endOffset, part.startOffset))
        )
          previous.setEnd(part.endContainer, part.endOffset);
        else {
          backdrop.add(part);
          previous = part;
        }
      }
      CSS.highlights.set(tintName, backdrop);
      marked = block;
    } else if (!prefs.shade && marked) {
      CSS.highlights.delete(tintName);
      marked = null;
    }
    const foreground = new Highlight(range);
    foreground.priority = 1;
    CSS.highlights.set(name, foreground);
    if (prefs.follow && !state.paused && !document.hidden) {
      const rect = range.getBoundingClientRect(),
        bar = host.getBoundingClientRect();
      let low = 20,
        high = innerHeight - 18;
      if (bar.height && bar.top < innerHeight / 2) low = Math.max(low, bar.bottom + 10);
      else if (bar.height) high = Math.min(high, bar.top - 10);
      const parent = word.node.parentElement;
      // Keep text visible in nested scrolling chat panes as well as documents.
      for (let el = parent; el && el !== document.body; el = el.parentElement) {
        if (el.scrollHeight <= el.clientHeight || !/(auto|scroll)/.test(getComputedStyle(el).overflowY))
          continue;
        const frame = el.getBoundingClientRect();
        const top = Math.max(frame.top + 10, low),
          bottom = Math.min(frame.bottom - 10, high);
        if (rect.top < top || rect.bottom > bottom) {
          el.scrollBy({ top: rect.top - (top + (bottom - top) * 0.4), behavior: "instant" });
          break;
        }
      }
      const now = range.getBoundingClientRect();
      if (now.top < low || now.bottom > high)
        window.scrollBy({ top: now.top - (low + (high - low) * 0.4), behavior: "instant" });
    }
  }

  selah.dock = {
    show,
    paint,
    notice,
    remove,
    clearHighlight,
    contains: (event) => event.composedPath().includes(host)
  };
})();
