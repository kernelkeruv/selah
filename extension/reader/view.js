/* Player layout and reflow. Only text tokens and a small set of format hints
   enter the extension shadow tree. No site markup or resources are cloned. */
(() => {
  const selah = globalThis.__selahReader;
  if (selah.view) return;
  const css = [
    ":host{max-width:var(--selah-width,600px)!important;container-type:inline-size!important}",
    ":host([data-hidden]){display:none!important}",
    ".panel{background:#232348;border-color:#bdb3fa66;opacity:var(--alpha,1);max-height:calc(100dvh - 44px);overflow-y:auto;scrollbar-width:thin}",
    ".panel:hover,.panel:focus-within{opacity:1}",
    ".caption{max-height:min(25dvh,180px);overflow-y:auto;align-items:baseline}",
    ".caption button{font-size:var(--size);font-family:var(--type)}",
    ".compact .brand,.compact .status,.compact .move,.compact .caption,.compact .contract,.compact .rate,.compact .grip{display:none}",
    ".compact .row{justify-content:center;gap:3px}.compact{padding:6px 7px;border-radius:32px}",
    ".compact button{height:30px;min-width:30px}.compact .toggle{height:32px;width:32px}",
    ".compact .progress{height:2px}.compact .strip{margin:0 25px}",
    ".grip{position:absolute;top:0;bottom:0;right:0;width:10px;cursor:ew-resize;touch-action:none}",
    ".grip:after{content:'';display:block;position:absolute;top:calc(50% - 9px);right:3px;width:3px;height:18px;border-radius:4px;background:#ffffff54}",
    ".paper{padding:15px clamp(14px,5cqw,44px);background:#fffdf8;color:#211f36;max-height:min(38dvh,390px);min-height:72px;overflow:auto;overscroll-behavior:contain;text-align:start;font:var(--size)/1.65 var(--type);border-radius:12px;scrollbar-width:thin}",
    ".paper p,.paper h3,.paper blockquote,.paper pre{padding:0;margin:0 0 .78em;white-space:normal;overflow-wrap:anywhere;opacity:.70}",
    ".paper .current{opacity:1}.paper :last-child{margin-bottom:0}",
    ".paper blockquote{border-inline-start:3px solid #8470c7;padding-inline-start:1em;font-style:italic}",
    ".paper h3{font-weight:680;font-size:1.25em;letter-spacing:-.02em;line-height:1.32;color:#30225e}",
    ".paper pre{font-family:monospace;font-size:.92em}.paper .item{padding-inline-start:1.3em;text-indent:-1.2em}",
    ".paper .item:before{content:attr(data-marker) ' ';color:#6545a3;font-weight:700}",
    ".paper .grid{display:block;overflow-x:auto;margin-bottom:.8em}.paper table{border-spacing:0;border-collapse:collapse;width:100%;font-size:.91em}.paper td,.paper th{border:1px solid #ddd6ec;padding:.38em .58em;vertical-align:top;overflow-wrap:break-word;opacity:.72;text-align:start}.paper th{background:#efeafc;color:#30225e;font-weight:700}.paper td.current,.paper th.current{opacity:1;background:#f7f1df}",
    ".paper h3[aria-level='1']{font-size:1.37em}.paper :is(h3[aria-level='3'],h3[aria-level='4'],h3[aria-level='5'],h3[aria-level='6']){font-size:1.07em}",
    ".paper .captionLine{font-style:italic}.paper span{border-radius:4px;cursor:pointer}.paper span:hover{text-decoration:underline}",
    ".paper .on{background:var(--word);color:var(--ink);outline:2px solid var(--word);text-decoration:none}",
    ".paper .bold{font-weight:700}.paper .italic{font-style:italic}",
    ".bookbar{display:flex;align-items:center;gap:6px;margin:7px 0;justify-content:space-between}",
    ".bookbar small{margin:0}.bookbar button{font-size:12px;padding:2px 7px;height:28px;background:#ffffff15}",
    ".bookbar button:disabled{opacity:.45}.bookbar .shrink,.bookbar .enlarge{font-size:15px;min-width:28px}",
    ".modes button{height:30px}",
    "@container(max-width:500px){.panel .brand,.panel .move{display:none}.row{gap:1px}.panel{padding-inline:8px}.row button{min-width:27px;padding:3px}.status small{font-size:10px}.bookbar .step{font-size:11px}}",
    "@container(max-width:395px){.panel .rate,.panel .status{display:none}.row{justify-content:space-evenly}.bookbar small{display:none}}",
    "@container(max-width:272px){.panel .previous,.panel .next,.bookbar .shrink,.bookbar .enlarge{display:none}.compact .previous,.compact .next{display:flex}}",
    "@container(max-width:220px){.compact .previous,.compact .next,.bookbar{display:none}}",
    "@media (forced-colors:active){.paper .on,.caption .on{outline:3px solid Highlight}}"
  ].join("\n");
  const fonts = {
    serif: '"Noto Serif",Georgia,serif',
    sans: "system-ui,sans-serif",
    mono: "ui-monospace,monospace"
  };
  function attach(refs, { host, node, button, icon }) {
    const { panel, action } = refs;
    const row = panel.querySelector(".row");
    const stop = row.querySelector(".stop");
    const change = (patch) => void action("appearance", patch);
    const contract = button("contract", "Minimize player", () => change({ player: "compact" }));
    const expand = button("expand", "Open reading view", () =>
      change({ player: host.dataset.player === "bar" ? "reader" : "bar" })
    );
    const hide = button("hide", "Hide player · Alt Shift Z to show", () => change({ player: "hidden" }));
    const move = row.querySelector(".move");
    row.insertBefore(contract, move);
    row.insertBefore(expand, move);
    row.insertBefore(hide, stop);
    const controls = node("div", "bookbar");
    const paper = node("div", "paper");
    paper.tabIndex = 0;
    paper.setAttribute("role", "region");
    paper.setAttribute("aria-label", "Reading view. Use the previous or next paragraph buttons to navigate.");
    const step = (back) => {
      const key = back ? "back-block" : "next-block";
      const btn = button("step", back ? "Previous paragraph" : "Next paragraph", () => action(key));
      btn.textContent = back ? "‹ Previous" : "Next ›";
      return btn;
    };
    const back = step(true),
      next = step(false);
    const number = node("small");
    function font(delta) {
      const b = button(delta < 0 ? "shrink" : "enlarge", delta < 0 ? "Smaller text" : "Larger text", () =>
        change({ textSize: refs.size + delta })
      );
      b.textContent = delta < 0 ? "A−" : "A+";
      return b;
    }
    controls.append(back, font(-2), number, font(2), next);
    const grip = node("div", "grip");
    grip.title = "Drag sideways to resize";
    let drag = null;
    grip.onpointerdown = (e) => {
      if (!e.isTrusted || !e.isPrimary || e.button !== 0) return;
      grip.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, width: host.getBoundingClientRect().width };
      e.preventDefault();
    };
    grip.onpointermove = (e) => {
      if (!drag || !grip.hasPointerCapture(e.pointerId)) return;
      drag.value = Math.max(
        320,
        Math.min(1080, Math.round((drag.width + 2 * (e.clientX - drag.x)) / 10) * 10)
      );
      host.style.setProperty("--selah-width", drag.value + "px", "important");
    };
    grip.onpointerup = () => {
      if (drag?.value) change({ playerWidth: drag.value });
      drag = null;
    };
    grip.onlostpointercapture = () => {
      drag = null;
    };
    panel.append(controls, paper, grip);
    let start = -1,
      end = -1,
      shown,
      active,
      oldMode;
    refs.layout = (state) => {
      const { prefs, words, index } = state;
      const current = words[index].block;
      const mode = prefs.player;
      const reading = mode === "reader";
      refs.size = prefs.textSize;
      host.toggleAttribute("data-hidden", mode === "hidden");
      host.toggleAttribute("data-top", prefs.placement === "top");
      if (!drag)
        host.style.setProperty(
          "--selah-width",
          (mode === "compact" ? 244 : prefs.playerWidth) + "px",
          "important"
        );
      panel.style.setProperty("--size", prefs.textSize + "px");
      panel.style.setProperty("--type", fonts[prefs.font]);
      panel.style.setProperty("--alpha", prefs.opacity / 100);
      panel.classList.toggle("compact", mode === "compact");
      host.dataset.player = mode;
      if (oldMode !== mode) {
        const title = mode === "bar" ? "Open reading view" : "Show standard player";
        expand.setAttribute("aria-label", title);
        expand.title = title;
        expand.replaceChildren(icon(mode === "bar" ? "expand" : "standard"));
        oldMode = mode;
      }
      controls.hidden = paper.hidden = !reading;
      if (!reading || !current) return;
      const blocks = words.sections;
      number.textContent = (current.id + 1).toLocaleString() + " / " + blocks.length.toLocaleString();
      back.disabled = !current.id;
      next.disabled = current.end >= state.limit;
      // Keep a window around the current passage. A single preformatted
      // line can be very long, so also cap the number of visible tokens.
      let first = Math.max(0, current.id - 1),
        last = Math.min(blocks.length - 1, current.id + 2);
      if (current.kind === "cell" && current.table) {
        // Include neighbouring cells without duplicating page markup or scripts.
        while (first > 0 && current.id - first < 16 && blocks[first - 1].table === current.table) first--;
        while (last < blocks.length - 1 && last - current.id < 20 && blocks[last + 1].table === current.table)
          last++;
      }
      const low = Math.max(
        blocks[first].start,
        current.start + Math.floor((index - current.start) / 300) * 300 - 120
      );
      const high = Math.min(blocks[last].end, low + 620, state.limit);
      if (start !== low || end !== high || shown !== current) {
        start = low;
        end = high;
        shown = current;
        paper.replaceChildren();
        let line, prev, table, row;
        for (let i = start; i < end; i++) {
          const w = words[i],
            block = w.block;
          if (block !== prev) {
            const tag = { quote: "blockquote", heading: "h3", code: "pre" }[block.kind] || "p";
            if (block.kind === "cell" && block.table) {
              if (prev?.table !== block.table) {
                const grid = node("div", "grid");
                table = node("table");
                grid.append(table);
                paper.append(grid);
              }
              if (!row || prev?.row !== block.row) {
                row = node("tr");
                table.append(row);
              }
              line = node(block.isHeader ? "th" : "td");
              line.colSpan = block.span;
              row.append(line);
            } else {
              line = node(tag, block.kind === "caption" ? "captionLine" : block.kind);
              paper.append(line);
            }
            line.dir = "auto";
            if (block.kind === "heading")
              line.setAttribute("aria-level", Math.min(6, Math.max(1, block.level)));
            if (block.marker) line.dataset.marker = block.marker;
            if (block === current) line.classList.add("current");
            prev = block;
          }
          if (w.before) line.append(i === block.start ? w.before.trimStart() : w.before);
          const token = node("span", "", w.text.slice(0, 160));
          token.dataset.index = i;
          if (w.strong) token.classList.add("bold");
          if (w.emphasis) token.classList.add("italic");
          token.onclick = (e) => {
            if (e.isTrusted && !shadowSelection()) action("seek", i);
          };
          line.append(token);
          if (w.after) line.append(w.after);
        }
      }
      function shadowSelection() {
        const sel = paper.getRootNode().getSelection?.();
        return sel && !sel.isCollapsed;
      }
      active?.classList.remove("on");
      active = paper.querySelector('[data-index="' + index + '"]');
      if (active) {
        active.classList.toggle("on", !!state.audible);
        const box = paper.getBoundingClientRect(),
          cell = active.getBoundingClientRect();
        const grid = active.closest(".grid");
        if (grid && (cell.left < box.left || cell.right > box.right))
          grid.scrollLeft += cell.left - box.left - 24;
        if (cell.top < box.top + 12 || cell.bottom > box.bottom - 16)
          paper.scrollTop += cell.top - box.top - box.height * 0.38;
      }
    };
  }
  selah.view = { css, attach };
})();
