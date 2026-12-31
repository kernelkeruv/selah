/* Capture mono PCM, with no third-party libraries or recorder on a web page. */
export const RATE = 22050;
const LIMIT = 16;
const stopped = (stream) => stream?.getTracks().forEach((t) => t.stop());

export async function record(onBlock, onEnd) {
  let stream, context, source, processor;
  const blocks = [];
  let ending = false,
    ended = false,
    size = 0,
    timeout,
    timer;
  function close() {
    clearTimeout(timeout);
    clearTimeout(timer);
    stopped(stream);
    source?.disconnect();
    processor?.disconnect();
    if (context) context.close().catch(() => {});
  }
  async function finish() {
    if (ended) return;
    ended = true;
    const rate = context.sampleRate;
    close();
    try {
      if (size < rate) throw Error("Too short. Record the whole line.");
      const samples = new Float32Array(size);
      let offset = 0;
      for (const data of blocks) {
        samples.set(data, offset);
        offset += data.length;
      }
      const buffer = new AudioBuffer({ numberOfChannels: 1, length: size, sampleRate: rate });
      buffer.copyToChannel(samples, 0);
      const pcm = await resample(buffer);
      onEnd(null, pcm);
    } catch (error) {
      onEnd(error);
    }
  }
  function stop() {
    if (ending || ended) return;
    ending = true;
    processor.port.postMessage("stop");
    stopped(stream);
    timeout = setTimeout(finish, 250);
  }
  function cancel() {
    ending = ended = true;
    close();
  }
  try {
    context = new AudioContext();
    await context.audioWorklet.addModule(new URL("microphone.js", import.meta.url).href);
    if (document.hidden) throw Error("Return to Selah before starting a take.");
    stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: { channelCount: 1, echoCancellation: false, autoGainControl: false, noiseSuppression: false }
    });
    if (document.hidden) throw Error("Return to Selah before starting a take.");
    source = context.createMediaStreamSource(stream);
    processor = new AudioWorkletNode(context, "selah-input", { numberOfInputs: 1, numberOfOutputs: 0 });
    processor.port.onmessage = (event) => {
      if (ended) return;
      if (event.data === "end") {
        finish();
        return;
      }
      const data = event.data;
      const max = context.sampleRate * LIMIT;
      const block = data.subarray(0, Math.min(max - size, data.length));
      blocks.push(block);
      size += block.length;
      if (size >= max) stop();
      else onBlock(block, size / context.sampleRate);
    };
    stream.getAudioTracks()[0].onended = stop;
    source.connect(processor);
    await context.resume();
    timer = setTimeout(stop, LIMIT * 1000 + 250);
    return { stop, cancel };
  } catch (error) {
    cancel();
    if (error.name === "NotAllowedError")
      throw Error("Microphone blocked. Allow it in Chrome for this studio, or import a short clip.");
    if (error.name === "NotFoundError") throw Error("No microphone found. Connect one or import a clip.");
    throw error;
  }
}

async function resample(buffer) {
  if (buffer.duration > LIMIT + 0.02 || buffer.duration < 1.5)
    throw Error("Choose a clip lasting 1.5 to 16 seconds.");
  const length = Math.min(Math.round(buffer.duration * RATE), RATE * LIMIT);
  const context = new OfflineAudioContext(1, length, RATE);
  const sample = context.createBufferSource();
  sample.buffer = buffer;
  sample.connect(context.destination);
  sample.start();
  const rendered = await context.startRendering();
  const samples = rendered.getChannelData(0);
  const pcm = new Int16Array(length);
  for (let i = 0; i < length; i++) pcm[i] = Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767);
  return new Uint8Array(pcm.buffer);
}

export async function imported(file) {
  if (!file || file.size > 10000000) throw Error("Select a short audio file under 10 MB.");
  const context = new OfflineAudioContext(1, 1, RATE);
  let buffer;
  try {
    buffer = await context.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw Error("Chrome could not open this recording. Try a WAV or MP3 clip.");
  }
  return resample(buffer);
}
export function encode(pcm) {
  let data = "";
  for (let start = 0; start < pcm.length; start += 0x4000)
    data += String.fromCharCode(...pcm.subarray(start, start + 0x4000));
  return btoa(data);
}
export function decode(data) {
  return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
}
export function wav(pcm) {
  const header = new ArrayBuffer(44),
    view = new DataView(header);
  const ascii = (i, s) => {
    for (const c of s) view.setUint8(i++, c.charCodeAt(0));
  };
  const int = (offset, value) => view.setUint32(offset, value, true);
  ascii(0, "RIFF");
  int(4, 36 + pcm.length);
  ascii(8, "WAVEfmt ");
  int(16, 16);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  int(24, RATE);
  int(28, RATE * 2);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  int(40, pcm.length);
  return URL.createObjectURL(new Blob([header, pcm], { type: "audio/wav" }));
}
