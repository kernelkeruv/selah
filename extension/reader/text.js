/* Build offsets into the existing text nodes. Never replace the site's
   markup, event handlers, caret or form data with a tokenized copy. */
(() => {
  const selah = (globalThis.__selahReader ||= {});
  if (selah.text) return;
  const PRIVATE = [
    "script",
    "style",
    "noscript",
    "template",
    "iframe",
    "embed",
    "object",
    "svg",
    "canvas",
    "video",
    "audio",
    "input",
    "button",
    "select",
    "textarea",
    "option",
    "datalist",
    "dialog:not([open])",
    "label",
    "[inert]",
    "[hidden]:not([hidden=until-found])",
    "[aria-hidden=true]",
    "[role=textbox]",
    "[role=combobox]",
    "[role=button]",
    "[role=menu]",
    "[role=toolbar]",
    "[role=switch]",
    "[role=slider]",
    "[role=checkbox]",
    "[role=radio]",
    "[role=searchbox]",
    "[contenteditable]:not([contenteditable=false])",
    "[data-selah-reader]",
    "[data-rr-selah]",
    ".sr-only",
    ".visually-hidden",
    ".screen-reader-text",
    ".katex-mathml"
  ].join(",");
  const CONTROL =
    PRIVATE + ",a,area,summary,[role=link],[role=tab],[role=menuitem],[onclick],[draggable=true]";
  const CHROME =
    "nav,aside,footer,body > header,[role=navigation],[role=contentinfo],[role=banner],[role=complementary],[role=search]";
  const HEAD = "h1,h2,h3,h4,h5,h6,[role=heading]";
  const LIST = "ul,ol,dl,li,[role=list],[role=listitem]";
  const TABLE = "table,[role=table],[role=grid]";
  const FIGURE = "figure,figcaption,[role=figure]";
  const LINK = "a[href],[role=link]";
  const CLUTTER = [
    "[role=dialog]",
    "dialog",
    "[role=alertdialog]",
    ".advertisement",
    ".ad-slot",
    ".ad-container",
    "[data-ad-slot]",
    ".social-share",
    ".share-buttons",
    ".share-tools",
    ".newsletter-signup",
    ".subscribe-widget",
    ".cookie-banner",
    ".cookie-notice",
    ".cookie-consent",
    "#cookie-banner",
    "#onetrust-banner-sdk",
    ".breadcrumbs",
    "[aria-label='Breadcrumb' i]",
    ".related-posts",
    ".related-articles",
    ".recommended-content",
    ".pagination",
    ".comments-area",
    "#comments",
    ".comment-list",
    ".post-navigation",
    ".site-header",
    ".site-footer",
    ".table-of-contents",
    "[role=doc-toc]",
    "[role=doc-backlink]",
    "[role=doc-noteref]",
    "sup.reference",
    ".skip-link",
    ".skip-to-content",
    "[data-selah-skip]"
  ].join(",");
  const SEMANTIC =
    HEAD + ",p,li,blockquote,figcaption,dt,dd,pre,td,th,caption,summary,[role=paragraph],[role=listitem]";
  function info(node, lists) {
    const el = node?.parentElement;
    const h = el?.closest(HEAD);
    if (h)
      return { kind: "heading", level: Number(h.getAttribute("aria-level")) || Number(h.localName[1]) || 2 };
    const li = el?.closest("li,[role=listitem]");
    if (li) {
      const list = li.parentElement;
      if (list?.localName !== "ol") return { kind: "item", marker: "•" };
      if (!lists.has(list)) {
        const positions = new Map();
        const items = Array.from(list.children).filter((item) => item.localName === "li");
        let current = list.reversed && !list.hasAttribute("start") ? items.length : list.start;
        for (const item of items) {
          if (item.hasAttribute("value")) current = item.value;
          positions.set(item, current + ".");
          current += list.reversed ? -1 : 1;
        }
        lists.set(list, positions);
      }
      return { kind: "item", marker: lists.get(list).get(li) || "•" };
    }
    if (el?.closest("blockquote")) return { kind: "quote" };
    const cell = el?.closest("td,th,[role=cell],[role=columnheader],[role=rowheader],[role=gridcell]");
    if (cell)
      return {
        kind: "cell",
        row: cell.closest("tr,[role=row]"),
        table: cell.closest(TABLE),
        isHeader: cell.matches("th,[role=columnheader],[role=rowheader]"),
        span: Math.min(16, cell.colSpan || 1)
      };
    if (el?.closest("figcaption,caption")) return { kind: "caption" };
    if (el?.closest("pre")) return { kind: "code" };
    return { kind: "paragraph" };
  }
  const CODE = "pre,code,[data-language],.highlight-source";
  const CJK =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}]/u;
  const readable = /[\p{L}\p{N}]/u;
  const sentence = /[.!?。！？…]["'“”’»\])}]*$/u;
  const abbr = /^(?:[A-Z]|Mr|Mrs|Ms|Dr|Prof|St|vs|e\.g|i\.e|Rev|Sr|Jr|No)\.$/i;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

  function visible(element) {
    return (
      element.isConnected &&
      !element.closest(PRIVATE) &&
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  }
  function interactive(event) {
    return event
      .composedPath()
      .some((node) => node.nodeType === 1 && (node.isContentEditable || node.matches(CONTROL)));
  }
  function rootFor(target) {
    if (target) {
      const area = target.closest("article,main,[role=main],[role=article]");
      if (area) return area;
      if (target.getRootNode() instanceof ShadowRoot) return target.getRootNode();
      return target.closest(CHROME) || document.body;
    }
    const best = (items) =>
      items
        .filter(visible)
        .map((el) => [el, el.innerText?.length || 0])
        .sort((a, b) => b[1] - a[1])[0];
    const main = best([...document.querySelectorAll("main,[role=main]")]);
    const base = main?.[0] || document.body;
    // Prefer a dominant article over unrelated material in a generic wrapper.
    const candidates = [
      ...base.querySelectorAll("article,[role=article],.article-body,.post-content,[itemprop=articleBody]")
    ].filter((el) => !el.closest(CHROME + "," + CLUTTER) && visible(el));
    if (candidates.length) {
      const article = best(candidates.slice(0, 80));
      const solo = candidates.length === 1;
      const hasOwnTitle = article?.[0].querySelector(HEAD);
      const externalTitle = base.querySelector("h1,[role=heading][aria-level='1']");
      if (
        article &&
        (solo || (article[1] > 450 && article[1] > (main?.[1] || base.innerText?.length || 0) * 0.64)) &&
        (hasOwnTitle || !externalTitle || article[0].contains(externalTitle)) &&
        article[1] > 0
      )
        return article[0];
    }
    return base;
  }

  function selectRange() {
    if (
      document.activeElement?.matches("input,textarea,select,[role=textbox]") ||
      document.activeElement?.isContentEditable
    )
      return null;
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    const ancestor = range.commonAncestorContainer;
    const base = ancestor.nodeType === 1 ? ancestor : ancestor.parentElement;
    return base?.closest(PRIVATE) || base?.isContentEditable ? null : range.cloneRange();
  }

  // A token can cross inline markup. Record both DOM endpoints so e.g.
  // "read<em>ing</em>" has one timing and a single continuous highlight.
  function tokenize(text, parts, out) {
    let at = 0,
      stop = 0;
    const initial = out.length;
    function emit(value, offset) {
      if (!readable.test(value) || out.length >= 150000) return;
      const end = offset + value.length;
      while (at + 1 < parts.length && parts[at + 1].base <= offset) ++at;
      const startPart = parts[at];
      while (at + 1 < parts.length && parts[at + 1].base < end) ++at;
      const endPart = parts[at];
      const word = {
        text: value,
        before: text.slice(stop, offset).replace(/\s+/gu, " ").slice(0, 40),
        node: startPart.node,
        from: offset - startPart.base + startPart.start,
        last: endPart.node,
        to: end - endPart.base + endPart.start,
        strong: !!startPart.node.parentElement?.closest("strong,b"),
        emphasis: !!startPart.node.parentElement?.closest("em,i"),
        break: false
      };
      stop = end;
      out.push(word);
    }
    for (const match of text.matchAll(/\S+/gu)) {
      const str = match[0];
      if (!CJK.test(str)) {
        emit(str, match.index);
        continue;
      }
      const terms = Array.from(segmenter.segment(str)).filter((part) => part.isWordLike);
      terms.forEach(({ index }, i) => {
        const first = i ? index : 0;
        emit(str.slice(first, terms[i + 1]?.index), match.index + first);
      });
    }
    if (out.length > initial) out.at(-1).after = text.slice(stop).trimEnd().replace(/\s+/g, " ").slice(0, 40);
  }

  function collect(
    root,
    { selection = null, skipCode = false, includeChrome = false, prefs = {}, headingsOnly = false } = {}
  ) {
    const result = [];
    const sections = (result.sections = []);
    const lists = new WeakMap();
    const skip = [
      skipCode && CODE,
      !includeChrome && CHROME,
      prefs.skipClutter !== false && !includeChrome && CLUTTER,
      !headingsOnly && prefs.headings === false && HEAD,
      prefs.lists === false && LIST,
      prefs.tables === false && TABLE,
      prefs.links === false && LINK,
      prefs.figures === false && FIGURE
    ]
      .filter(Boolean)
      .join(",");
    let text = "",
      parts = [],
      count = 0;
    const flush = () => {
      if (parts.length) {
        const start = result.length;
        tokenize(text, parts, result);
        if (result.length > start) {
          const block = {
            ...info(result[start].node, lists),
            start,
            end: result.length,
            id: sections.length
          };
          sections.push(block);
          for (let j = start; j < result.length; j++) result[j].block = block;
          result.at(-1).break = true;
        }
      }
      text = "";
      parts = [];
    };
    function walk(node, depth = 0) {
      if (depth > 250 || count > 4_000_000 || result.length >= 150000) {
        result.truncated = true;
        return;
      }
      if (selection && !selection.intersectsNode(node)) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const start = node === selection?.startContainer ? selection.startOffset : 0;
        const end = node === selection?.endContainer ? selection.endOffset : node.length;
        if (start >= end) return;
        if (headingsOnly && !node.parentElement?.closest(HEAD)) return;
        const piece = node.data.slice(start, Math.min(end, start + 4_000_000 - count));
        if (piece.length < end - start) result.truncated = true;
        count += piece.length;
        if (
          node.parentElement &&
          piece.includes("\n") &&
          /^(pre|pre-wrap|pre-line|break-spaces)$/.test(getComputedStyle(node.parentElement).whiteSpace)
        ) {
          let cursor = 0;
          for (const line of piece.split("\n")) {
            if (cursor) flush();
            parts.push({ node, base: text.length, start: start + cursor });
            text += line;
            cursor += line.length + 1;
          }
        } else {
          parts.push({ node, base: text.length, start });
          text += piece;
        }
        if (text.length > 32000) flush();
        return;
      }
      let block = false;
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (
          node.matches(PRIVATE) ||
          node.isContentEditable ||
          (skip && node.matches(skip) && (node !== root || !node.matches(CHROME)))
        ) {
          if (text) text += " ";
          return;
        }
        if (node.tagName === "BR" || node.tagName === "HR") {
          flush();
          return;
        }
        const css = getComputedStyle(node);
        if (
          css.display === "none" ||
          css.visibility !== "visible" ||
          css.contentVisibility === "hidden" ||
          css.opacity === "0" ||
          (css.fontSize === "0px" && !node.childElementCount) ||
          (css.getPropertyValue("-webkit-text-security") !== "none" &&
            !!css.getPropertyValue("-webkit-text-security"))
        )
          return;
        block =
          node.matches(SEMANTIC) ||
          !["contents", "inline", "inline-block", "inline-flex", "ruby", "ruby-text"].includes(css.display);
        if (block) flush();
        if (node.tagName === "DETAILS" && !node.open) {
          const summary = node.querySelector(":scope > summary");
          if (summary) walk(summary, depth + 1);
          flush();
          return;
        }
        if (node.shadowRoot && !selection) {
          flush();
          walk(node.shadowRoot, depth + 1);
          flush();
          return;
        }
        if (node instanceof HTMLSlotElement && node.assignedNodes().length) {
          flush();
          for (const item of node.assignedNodes({ flatten: true })) walk(item, depth + 1);
          flush();
          return;
        }
      }
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (count >= 4_000_000 || result.length >= 150000) {
          result.truncated = true;
          break;
        }
        walk(child, depth + 1);
      }
      if (block) flush();
    }
    if (root?.nodeType === 1 && root.closest(PRIVATE)) return result;
    if (root) walk(root);
    flush();
    return result;
  }

  function page(prefs) {
    const full = prefs.scope === "full",
      headingsOnly = prefs.scope === "headings";
    const root = full ? document.body : rootFor();
    const skipCode = prefs.skipCode && document.contentType !== "text/plain";
    return collect(root, { prefs, skipCode, includeChrome: full, headingsOnly });
  }
  function selection(range) {
    const ancestor = range.commonAncestorContainer;
    return collect(ancestor, { selection: range, includeChrome: true });
  }
  function rangeOf(word) {
    if (
      !word?.node.isConnected ||
      !word.last.isConnected ||
      word.from > word.node.length ||
      word.to > word.last.length
    )
      return null;
    const range = document.createRange();
    range.setStart(word.node, word.from);
    range.setEnd(word.last, word.to);
    return range;
  }

  function clickWords(event, prefs, reply) {
    const roots = event.composedPath().filter((el) => el instanceof ShadowRoot);
    const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY, { shadowRoots: roots });
    const fallback = !caret && document.caretRangeFromPoint?.(event.clientX, event.clientY);
    const node = caret?.offsetNode || fallback?.startContainer;
    const offset = caret?.offset ?? fallback?.startOffset;
    if (node?.nodeType !== Node.TEXT_NODE || node.parentElement?.closest(PRIVATE)) return null;
    const root = reply || (node.parentElement ? rootFor(node.parentElement) : node.getRootNode());
    const words = collect(root, {
      skipCode: prefs.skipCode && !node.parentElement?.closest(CODE),
      includeChrome: !!node.parentElement?.closest(CHROME) || prefs.scope === "full",
      prefs
    });
    const index = words.findIndex((word) => {
      if (node !== word.node && node !== word.last && word.node === word.last) return false;
      if ((word.node === node && word.from > offset) || (word.last === node && word.to < offset))
        return false;
      const r = rangeOf(word);
      return (
        r?.isPointInRange(node, offset) &&
        Array.from(r.getClientRects()).some(
          (rect) =>
            event.clientX >= rect.left - 1 &&
            event.clientX <= rect.right + 1 &&
            event.clientY >= rect.top - 1 &&
            event.clientY <= rect.bottom + 1
        )
      );
    });
    return index < 0 ? null : { words, index };
  }

  function sentenceEnd(word) {
    return sentence.test(word.text) && !abbr.test(word.text);
  }
  function chunk(words, from, limit = words.length) {
    let end = from,
      size = 0;
    while (end < limit && end - from < 28) {
      const word = words[end];
      const length = word.text.length > 145 ? 16 : word.text.length;
      if (size && size + length + 1 > 205) break;
      ++end;
      size += length + 1;
      if (word.break || sentenceEnd(word) || (size > 130 && /[,;:]$/.test(word.text))) break;
    }
    const values = words.slice(from, end).map((w) => (w.text.length > 145 ? "long identifier" : w.text));
    return { from, end, values };
  }

  selah.text = {
    visible,
    interactive,
    selectRange,
    rootFor,
    rangeOf,
    collect,
    page,
    selection,
    clickWords,
    sentenceEnd,
    chunk,
    privateSelector: PRIVATE
  };
})();
