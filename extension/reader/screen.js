/* Accessible names and structural navigation for rendered web content.
   Do not use field values or editable content as accessible names. */
(() => {
  const selah = (globalThis.__selahReader ||= {});
  if (selah.screen) return;
  const localUI = "[data-selah-reader],[data-rr-selah]";
  const hidden = localUI + ",[hidden],[inert],[aria-hidden=true],script,style,noscript,template";
  const editable =
    'input,select,textarea,[contenteditable]:not([contenteditable="false"]),[role=textbox],[role=searchbox],[role=combobox]';
  const privateText = hidden + "," + editable + ',[role=application],option,[autocomplete="one-time-code"]';
  const liveSelector = "[role=alert],[role=status],[aria-live=assertive],[aria-live=polite]";
  const roles = {
    a: "link",
    button: "button",
    nav: "navigation",
    main: "main",
    aside: "complementary",
    article: "article",
    section: "region",
    header: "banner",
    footer: "content info",
    form: "form",
    select: "combo box",
    textarea: "multiline edit",
    table: "table",
    img: "image",
    summary: "disclosure",
    dialog: "dialog",
    progress: "progress bar",
    output: "status",
    li: "list item",
    ol: "ordered list",
    ul: "list",
    p: "paragraph",
    th: "column header",
    td: "cell",
    fieldset: "group",
    details: "details",
    address: "address"
  };
  const fields = {
    checkbox: "checkbox",
    radio: "radio button",
    password: "password field",
    submit: "submit button",
    reset: "reset button",
    button: "button",
    range: "slider",
    search: "search field",
    file: "file picker",
    number: "number field",
    email: "email field",
    tel: "phone field",
    url: "address field",
    date: "date field",
    color: "colour picker"
  };
  const quick = {
    h: ["heading", "h1,h2,h3,h4,h5,h6,[role=heading]"],
    k: ["link", "a[href],[role=link]"],
    b: ["button", "button,summary,[role=button],input[type=button],input[type=submit]"],
    f: [
      "field",
      "input:not([type=hidden]),select,textarea,[role=combobox],[role=textbox],[role=switch],[role=checkbox]"
    ],
    r: [
      "landmark",
      "main,nav,aside,body > header,body > footer,form[aria-label],[role=main],[role=navigation],[role=banner],[role=region],[role=search],[role=complementary]"
    ],
    g: ["graphic", "img:not([alt='']),[role=img]"],
    t: ["table", "table,[role=grid],[role=table]"],
    p: ["paragraph", "p,li,blockquote,[role=paragraph]"]
  };
  const clean = (value) => (value || "").replace(/\s+/gu, " ").trim().slice(0, 260);
  const omitted = (el) =>
    !el?.isConnected ||
    !!el.closest(hidden) ||
    !el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  function labelText(el) {
    if (!el || el.closest(privateText)) return "";
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let value = "",
      n = 0;
    while (walk.nextNode() && value.length < 260 && n++ < 256) {
      if (!walk.currentNode.parentElement?.closest(privateText))
        value += " " + walk.currentNode.data.slice(0, 260);
    }
    return clean(value);
  }
  function labelled(el, attr) {
    const ids = clean(el.getAttribute(attr)).split(" ").slice(0, 6);
    return clean(
      ids
        .filter(Boolean)
        .map((id) => labelText(el.getRootNode().getElementById(id)))
        .join(" ")
    );
  }
  function describe(el) {
    if (!el || el === document.body || el === document.documentElement)
      return clean(document.title) + " · document";
    const tag = el.localName;
    const aria = clean(el.getAttribute("role")).split(" ")[0];
    const heading = /^h[1-6]$/.test(tag) || aria === "heading";
    const kind =
      tag === "input" && el.type === "password"
        ? "password field"
        : heading
          ? "heading level " + (Number(el.getAttribute("aria-level")) || Number(tag[1]) || 2)
          : aria ||
            (tag === "input"
              ? fields[el.type] || "edit"
              : el.isContentEditable
                ? "edit"
                : roles[tag] || "item");
    let name =
      labelled(el, "aria-labelledby") ||
      clean(el.getAttribute("aria-label")) ||
      clean(
        Array.from(el.labels || [])
          .map(labelText)
          .join(" ")
      ) ||
      clean(el.getAttribute("alt")) ||
      clean(el.getAttribute("title"));
    if (!name && !el.matches(editable)) {
      if (tag === "table") name = labelText(el.caption);
      else if (!el.matches(quick.r[1] + ",form,article,section,dialog,details,ul,ol,fieldset"))
        name = labelText(el);
    }
    const parts = [name, kind];
    if (el.matches("input[type=checkbox],input[type=radio]"))
      parts.push(el.indeterminate ? "mixed" : el.checked ? "checked" : "not checked");
    else if (el.hasAttribute("aria-checked"))
      parts.push(
        el.getAttribute("aria-checked") === "mixed"
          ? "mixed"
          : el.getAttribute("aria-checked") === "true"
            ? "checked"
            : "not checked"
      );
    if (tag === "summary") parts.push(el.parentElement?.open ? "expanded" : "collapsed");
    for (const [attr, yes, no] of [
      ["expanded", "expanded", "collapsed"],
      ["pressed", "pressed", "not pressed"],
      ["selected", "selected", "not selected"]
    ]) {
      if (el.hasAttribute("aria-" + attr)) parts.push(el.getAttribute("aria-" + attr) === "true" ? yes : no);
    }
    if (el.matches(":disabled,[aria-disabled=true]")) parts.push("disabled");
    if (el.matches(":required,[aria-required=true]")) parts.push("required");
    if (el.matches("[readonly],[aria-readonly=true]")) parts.push("read only");
    if (el.matches("[aria-invalid=true]")) parts.push("invalid");
    if (el.matches("[aria-current]:not([aria-current=false])")) parts.push("current");
    if (el.matches("table,[role=grid]") && el.rows?.length)
      parts.push(el.rows.length + " rows", (el.rows[0]?.cells?.length || 0) + " columns");
    const help = labelled(el, "aria-describedby");
    if (help && help !== name && !el.matches(editable)) parts.push(help);
    return parts.filter(Boolean).join(", ").slice(0, 420);
  }
  function active() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  function connect({ speak, busy, signal }) {
    let enabled = false,
      browsing = false,
      point = null,
      quiet = false,
      focusTimer,
      liveTimer,
      observing;
    const pending = new Set(),
      seen = new WeakMap();
    function announce(el, manual = false) {
      if (!el || el.closest(localUI) || (el !== document.body && omitted(el))) return;
      const message = describe(el);
      if (message) speak(message, el, manual ? "focus" : "screen");
    }
    function focus(el) {
      if (quiet || !el || el.closest(localUI)) return;
      point = el;
      clearTimeout(focusTimer);
      if (!enabled && !browsing) return;
      focusTimer = setTimeout(() => {
        if (el === active() && document.hasFocus() && !document.hidden && (enabled || browsing))
          announce(el, browsing);
      }, 70);
    }
    function flush() {
      if (!enabled || document.hidden || !document.hasFocus()) {
        pending.clear();
        return;
      }
      for (const el of pending) {
        if (!el.isConnected || el.closest(privateText + ", [aria-busy=true],[aria-live=off]")) continue;
        const wording = labelText(el);
        if (!wording || seen.get(el) === wording) continue;
        const urgent = el.matches("[role=alert],[aria-live=assertive]");
        if (busy()) {
          if (!urgent) {
            liveTimer = setTimeout(flush, 400);
            return;
          }
          // Give an active manual narration priority over automatic alerts.
          if (busy() === "reading") continue;
        }
        seen.set(el, wording);
        pending.delete(el);
        speak((urgent ? "Alert. " : "") + wording, el, "screen");
        if (pending.size) liveTimer = setTimeout(flush, 400);
        return;
      }
      pending.clear();
    }
    function watch(changes) {
      function enqueue(el) {
        if (el && !el.closest(privateText) && pending.size < 10) pending.add(el);
      }
      for (const c of changes) {
        const el = c.target.nodeType === 1 ? c.target : c.target.parentElement;
        if (!el || el.closest(localUI)) continue;
        if (c.type === "attributes" && el === active() && c.attributeName !== "aria-busy") focus(el);
        if (!document.hasFocus() || document.hidden) continue;
        enqueue(el.closest(liveSelector));
        for (const child of c.addedNodes)
          if (child.nodeType === 1 && !child.closest(localUI)) {
            if (child.matches(liveSelector)) enqueue(child);
            else enqueue(child.querySelector(liveSelector));
          }
      }
      if (pending.size) {
        clearTimeout(liveTimer);
        liveTimer = setTimeout(flush, 280);
      }
    }
    function configure(on) {
      if (enabled === !!on) return;
      enabled = !!on;
      clearTimeout(focusTimer);
      clearTimeout(liveTimer);
      pending.clear();
      observing?.disconnect();
      if (!enabled) return;
      observing = new MutationObserver(watch);
      observing.observe(document, {
        subtree: true,
        characterData: true,
        childList: true,
        attributes: true,
        attributeFilter: [
          "aria-expanded",
          "aria-selected",
          "aria-checked",
          "aria-pressed",
          "aria-busy",
          "open"
        ]
      });
    }
    const focusHere = () =>
      announce(browsing && point?.isConnected ? point : active() || document.body, true);
    function toggle() {
      browsing = !browsing;
      point = active();
      speak(
        browsing
          ? "Browse mode. H for headings, K for links, B for buttons, question mark for help."
          : "Browse mode off.",
        document.body,
        "focus"
      );
    }
    function move(key, back) {
      const [kind, filter] = quick[key];
      const matches = [];
      function scan(root, depth = 0) {
        if (depth > 12) return;
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        while (walk.nextNode()) {
          const el = walk.currentNode;
          if (el.matches(filter) && !omitted(el) && !el.parentElement?.closest(editable)) matches.push(el);
          if (el.shadowRoot && !omitted(el)) scan(el.shadowRoot, depth + 1);
        }
      }
      scan(document);
      if (!matches.length) return speak("No " + kind + " found.", document.body, "focus");
      const i = matches.indexOf(point);
      let item;
      if (i >= 0) item = matches[(i + (back ? -1 : 1) + matches.length) % matches.length];
      else if (point?.isConnected && point !== document.body) {
        const items = back ? [...matches].reverse() : matches;
        item = items.find(
          (el) =>
            point.compareDocumentPosition(el) &
            (back ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING)
        );
      }
      point = item ||= back ? matches.at(-1) : matches[0];
      clearTimeout(focusTimer);
      item.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
      quiet = true;
      try {
        if (item.matches("button,summary,a[href],input,select,textarea,[tabindex]"))
          item.focus({ preventScroll: true });
      } finally {
        quiet = false;
      }
      announce(item, true);
    }
    function keys(e) {
      if (
        !e.isTrusted ||
        e.defaultPrevented ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.composedPath().some((n) => n.nodeType === 1 && n.matches(localUI))
      )
        return;
      const key = e.key.toLowerCase();
      if (e.altKey && e.shiftKey && key === "m" && (enabled || browsing)) {
        e.preventDefault();
        toggle();
        return;
      }
      if (!browsing || e.altKey) return;
      if (key === "escape") {
        browsing = false;
        clearTimeout(focusTimer);
        return;
      }
      // Never intercept single letters while typing, including in shadow editors.
      if (
        e
          .composedPath()
          .some(
            (n) => n.nodeType === 1 && (n.isContentEditable || n.matches(editable + ", [role=application]"))
          )
      )
        return;
      if (!(Object.hasOwn(quick, key) || key === "?" || key === ".")) return;
      e.preventDefault();
      e.stopPropagation();
      if (key === "?")
        speak(
          "H headings. K links. B buttons. F fields. R regions. P paragraphs. G graphics. T tables. Shift goes back. Period repeats. Escape exits.",
          document.body,
          "focus"
        );
      else if (key === ".") focusHere();
      else move(key, e.shiftKey);
    }
    document.addEventListener("focusin", (e) => focus(e.composedPath()[0]), { capture: true, signal });
    document.addEventListener(
      "change",
      (e) => {
        if (e.target.matches?.("input[type=checkbox],input[type=radio]")) focus(e.target);
      },
      { capture: true, signal }
    );
    document.addEventListener("keydown", keys, { capture: true, signal });
    signal.addEventListener("abort", () => {
      configure(false);
      clearTimeout(focusTimer);
    });
    return {
      configure,
      focusHere,
      toggle,
      leave() {
        browsing = false;
        clearTimeout(focusTimer);
      }
    };
  }
  selah.screen = { connect, describe };
})();
