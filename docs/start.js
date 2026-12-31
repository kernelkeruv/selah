"use strict";
const el = (id) => document.getElementById(id);
if (location.protocol === "file:") {
  el("folder").textContent = decodeURIComponent(new URL("extension", location.href).pathname);
}
for (const button of document.querySelectorAll("[data-copy]")) {
  const label = button.textContent;
  button.onclick = async () => {
    const source = el(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(source.textContent);
      button.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(source);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = "Press Ctrl+C";
    }
    setTimeout(() => (button.textContent = label), 2300);
  };
}
const captions = {
  page: "Page options and how long the reading will take",
  review: "Review list with the second paragraph unchecked",
  player: "Player options for size, opacity, typeface, position, captions and hiding"
};
for (const option of document.querySelectorAll("[data-shot]")) {
  option.onclick = () => {
    for (const b of document.querySelectorAll("[data-shot]")) b.setAttribute("aria-pressed", b === option);
    el("toolbar").src = "docs/screens/" + option.dataset.shot + ".png";
    el("toolbar").alt = captions[option.dataset.shot];
  };
}
