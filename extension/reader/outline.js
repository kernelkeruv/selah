/* The popup gets short excerpts. Page-specific exclusions live in the
   document that owns the text, without URLs or page text in storage. */
(() => {
  const selah = globalThis.__selahReader;
  if (selah.outline) return;
  const pageSize = 24;
  let skipped = new WeakMap();
  let preview;
  const stale = "The page changed. Open the paragraph list again.";
  function reference(words, block) {
    const first = words[block.start],
      last = words[block.end - 1];
    return {
      node: new WeakRef(first.node),
      from: first.from,
      first: first.text.slice(0, 120),
      end: new WeakRef(last.last),
      to: last.to,
      last: last.text.slice(0, 120),
      length: block.end - block.start
    };
  }
  function matches(ref, words, block) {
    if (!ref || !block) return false;
    const first = words[block.start],
      last = words[block.end - 1];
    return (
      ref.node.deref() === first.node &&
      ref.from === first.from &&
      ref.first === first.text.slice(0, 120) &&
      ref.end.deref() === last.last &&
      ref.to === last.to &&
      ref.last === last.text.slice(0, 120) &&
      ref.length === block.end - block.start
    );
  }
  function excluded(words, block) {
    const first = words[block.start];
    return matches(skipped.get(first.node)?.get(first.from), words, block);
  }
  function change(words, block, include) {
    const first = words[block.start];
    const map = skipped.get(first.node) || new Map();
    if (include) map.delete(first.from);
    else map.set(first.from, reference(words, block));
    if (map.size) skipped.set(first.node, map);
    else skipped.delete(first.node);
  }
  function filter(words, startAt = 0) {
    const kept = [];
    kept.sections = [];
    kept.truncated = words.truncated;
    let at;
    for (const block of words.sections) {
      if (excluded(words, block)) continue;
      if (block.id === startAt) at = kept.length;
      const next = {
        ...block,
        id: kept.sections.length,
        start: kept.length,
        end: kept.length + block.end - block.start
      };
      kept.sections.push(next);
      for (let n = block.start; n < block.end; n++) {
        const w = words[n];
        w.block = next;
        kept.push(w);
      }
    }
    return { words: kept, at };
  }
  function review(prefs, detail = {}) {
    const all = selah.text.page(prefs);
    const { action, id, revision } = detail;
    if (action === "restore") skipped = new WeakMap();
    if (action === "change" || action === "start") {
      const block = all.sections[id];
      if (
        !Number.isInteger(id) ||
        preview?.revision !== revision ||
        !matches(preview?.refs.get(id), all, block)
      )
        return { error: stale };
      if (action === "change") change(all, block, detail.include === true);
      else {
        const result = filter(all, id);
        return result.at === undefined ? { error: stale } : result;
      }
    }
    const total = all.sections.length;
    const offset =
      Math.min(
        Math.max(0, Math.floor((total - 1) / pageSize)),
        Math.max(0, Math.floor(Number(detail.page) || 0))
      ) * pageSize;
    const rows = [];
    if (detail.list) {
      preview = { revision: crypto.randomUUID(), refs: new Map() };
      for (const block of all.sections.slice(offset, offset + pageSize)) {
        const { id, start, end, kind, marker } = block;
        preview.refs.set(id, reference(all, block));
        const snippet = all
          .slice(start, Math.min(end, start + 36))
          .map((w) => w.text.slice(0, 150))
          .join(" ");
        rows.push({
          id,
          kind,
          marker,
          words: end - start,
          include: !excluded(all, block),
          text: snippet.slice(0, 190) + (snippet.length > 190 || end - start > 36 ? "…" : "")
        });
      }
    }
    const { words } = filter(all);
    return {
      count: words.length,
      blocks: words.sections.length,
      total,
      rows,
      offset,
      revision: detail.list ? preview.revision : undefined,
      more: offset + pageSize < total,
      truncated: !!all.truncated,
      excerpt: words
        .slice(0, 18)
        .map((w) => w.text.slice(0, 70) + (w.break ? "  ·" : ""))
        .join(" ")
        .replace(/\s+·$/, "")
    };
  }
  selah.outline = { review, page: (prefs) => filter(selah.text.page(prefs)).words };
})();
