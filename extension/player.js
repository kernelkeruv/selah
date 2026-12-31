/* Audio lives on the extension origin, away from site JavaScript and CSP. */
"use strict";
let current = null;

const localVoices = () => speechSynthesis.getVoices().filter((v) => v.localService === true);
async function devices() {
  if (!localVoices().length) {
    await new Promise((resolve) => {
      const done = () => {
        clearTimeout(timeout);
        speechSynthesis.removeEventListener("voiceschanged", done);
        resolve();
      };
      const timeout = setTimeout(done, 800);
      speechSynthesis.addEventListener("voiceschanged", done);
    });
  }
  return localVoices().map((v) => ({ name: v.name, lang: v.lang, id: v.voiceURI }));
}

function dispose() {
  const prev = current;
  current = null;
  if (!prev) return;
  clearInterval(prev.ticker);
  clearTimeout(prev.watchdog);
  if (prev.audio) {
    prev.audio.onended = prev.audio.onerror = null;
    prev.audio.pause();
    prev.audio.removeAttribute("src");
    prev.audio.load();
    URL.revokeObjectURL(prev.url);
  }
  if (prev.utterance) speechSynthesis.cancel();
}

function event(state, action, data = {}) {
  if (current !== state) return;
  chrome.runtime
    .sendMessage({
      to: "worker",
      type: "clock",
      token: state.token,
      segment: state.segment,
      action,
      ...data
    })
    .then((reply) => {
      if (current === state && !reply?.ok) dispose();
    })
    .catch(() => {
      if (current === state) dispose();
    });
}

function finish(state, error) {
  if (current !== state) return;
  event(state, error ? "error" : "end", { error });
  dispose();
}

function word(state, index) {
  if (current !== state || index === state.last || state.paused) return;
  state.last = index;
  event(state, "word", { index });
}

function adjust(state) {
  if (state.audio) {
    state.audio.playbackRate = state.prefs.rate;
    state.audio.volume = state.prefs.volume;
    state.audio.preservesPitch = true;
  }
}

function resume(state) {
  state.paused = false;
  if (state.audio) {
    state.audio.play().catch(() => {
      if (!state.paused) finish(state, "Playback was blocked. Try Read again.");
    });
  } else if (state.utterance) {
    if (!state.started) {
      speechSynthesis.speak(state.utterance);
      state.started = true;
    } else speechSynthesis.resume();
  }
}

function nativeAudio(state, clip) {
  const bytes = Uint8Array.from(atob(clip.audio), (c) => c.charCodeAt(0));
  state.url = URL.createObjectURL(
    new Blob([bytes], { type: clip.mime === "audio/wav" ? "audio/wav" : "audio/mpeg" })
  );
  const audio = (state.audio = new Audio(state.url));
  audio.preload = "auto";
  adjust(state);
  audio.onended = () => finish(state);
  audio.onerror = () => finish(state, "Chrome could not decode the voice clip.");
  const tick = () => {
    if (audio.paused || state.paused) return;
    const ms = audio.currentTime * 1000;
    if (ms < clip.times[0]) return;
    let index = Math.max(0, state.last);
    while (index + 1 < clip.times.length && clip.times[index + 1] <= ms) ++index;
    word(state, index);
  };
  audio.ontimeupdate = audio.onplaying = tick;
  state.ticker = setInterval(tick, 32);
  if (!state.paused) resume(state);
}

function deviceAudio(state, words) {
  const voices = localVoices();
  const voice =
    voices.find((v) => v.voiceURI === state.prefs.device) ||
    voices.find((v) => v.lang.toLowerCase() === state.lang.toLowerCase()) ||
    voices.find((v) => v.lang.split("-")[0] === state.lang.split("-")[0]) ||
    voices.find((v) => v.default) ||
    voices[0];
  // Never allow Web Speech to choose a network service implicitly.
  if (!voice) return finish(state, "No on-device voice is available.");
  const utterance = (state.utterance = new SpeechSynthesisUtterance(words.join(" ")));
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.volume = state.prefs.volume;
  utterance.rate = state.prefs.rate;
  let pos = 0;
  const starts = words.map((w) => {
    const start = pos;
    pos += w.length + 1;
    return start;
  });
  utterance.onstart = () => {
    word(state, 0);
    state.startTime = performance.now();
    // Engines without word events get an approximate clock, clearly
    // distinguished from Piper's measured word positions.
    state.ticker = setInterval(() => {
      if (state.paused || state.hasBoundaries) return;
      const fraction =
        ((performance.now() - state.startTime) * state.prefs.rate) / Math.max(450, words.length * 370);
      word(state, Math.min(words.length - 1, Math.floor(fraction * words.length)));
    }, 75);
  };
  utterance.onboundary = (e) => {
    if (e.name !== "word") return;
    state.hasBoundaries = true;
    word(
      state,
      Math.max(
        0,
        starts.findLastIndex((x) => x <= e.charIndex)
      )
    );
  };
  utterance.onend = () => finish(state);
  utterance.onerror = () => finish(state, "The device voice could not speak this phrase.");
  if (!state.paused) resume(state);
}

function handle(msg) {
  if (msg.type === "play") {
    dispose();
    const { token, segment, prefs, paused, lang } = msg;
    const state = (current = { token, segment, prefs, paused, lang, last: -1 });
    try {
      if (msg.clip) nativeAudio(state, msg.clip);
      else deviceAudio(state, msg.words);
    } catch {
      dispose();
      return { error: "Unable to start playback." };
    }
    return { playing: true };
  }
  const state = current;
  if (!state || state.token !== msg.token) return { absent: true };
  switch (msg.type) {
    case "stop":
      dispose();
      break;
    case "pause":
      state.paused = true;
      state.pauseTime = performance.now();
      if (state.audio) state.audio.pause();
      else speechSynthesis.pause();
      break;
    case "resume":
      if (state.paused) {
        if (state.startTime && state.pauseTime) state.startTime += performance.now() - state.pauseTime;
        resume(state);
      }
      break;
    case "adjust":
      state.prefs = msg.prefs;
      adjust(state);
      break;
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab || msg?.to !== "player") return;
  if (msg.type === "devices") {
    devices()
      .then((voices) => reply({ voices }))
      .catch(() => reply({ voices: [] }));
    return true;
  }
  reply(handle(msg));
});
