// Runs only in the extension's recording tab after a user starts a take.
class SelahInput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(2048);
    this.used = 0;
    this.port.onmessage = () => {
      this.flush();
      this.port.postMessage("end");
      this.ended = true;
    };
  }
  flush() {
    if (!this.used) return;
    const samples = this.block.slice(0, this.used);
    this.port.postMessage(samples, [samples.buffer]);
    this.used = 0;
  }
  process(inputs) {
    if (this.ended) return false;
    const channels = inputs[0];
    if (!channels.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      this.block[this.used++] = sum / channels.length;
      if (this.used === this.block.length) this.flush();
    }
    return true;
  }
}
registerProcessor("selah-input", SelahInput);
