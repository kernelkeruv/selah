"use strict";
// Shared by Selah and the offline guide. The extension cannot inspect its
// unpacked path. The guide can calculate it from its own local file URL.
(() => {
  const byId = (id) => document.getElementById(id);
  const browser = byId("installBrowser");
  const choices = {
    "google-chrome": "Google Chrome",
    "BraveSoftware/Brave-Browser": "Brave",
    chromium: "Chromium"
  };
  const local = location.protocol === "file:";
  const file = local ? decodeURIComponent(new URL("scripts/install.py", location.href).pathname) : "";
  const executable = local
    ? "'" + file.replaceAll("'", "'\\''") + "'"
    : '"$HOME/dev/selah/scripts/install.py"';

  function showCommand() {
    const name = choices[browser.value];
    const command = "python3 " + executable + " --browser " + browser.value;
    byId("installCommand").textContent = command;
    if (byId("checkCommand")) byId("checkCommand").textContent = command + " --check";
    if (byId("url"))
      byId("url").textContent = name === "Brave" ? "brave://extensions" : "chrome://extensions";
    for (const label of document.querySelectorAll("[data-browser-name]")) label.textContent = name;
    byId("copyInstaller").textContent = "Copy command";
  }
  browser.replaceChildren(...Object.entries(choices).map(([value, label]) => new Option(label, value)));
  let chosen = false;
  browser.onchange = () => {
    chosen = true;
    showCommand();
  };
  showCommand();
  if (typeof navigator.brave?.isBrave === "function") {
    navigator.brave
      .isBrave()
      .then((yes) => {
        if (yes && !chosen) {
          browser.value = "BraveSoftware/Brave-Browser";
          showCommand();
        }
      })
      .catch(() => {});
  }
  byId("copyInstaller").onclick = async () => {
    const code = byId("installCommand");
    const button = byId("copyInstaller");
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = "Press Ctrl+C";
    }
    setTimeout(() => (button.textContent = "Copy command"), 2500);
  };
})();
