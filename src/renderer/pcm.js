// Batch 16 kHz mono frames into 64 ms messages, independent of display refresh.
class Pcm extends AudioWorkletProcessor {
  samples = new Int16Array(1024);
  offset = 0;
  process(inputs) {
    for (const sample of inputs[0]?.[0] || []) {
      this.samples[this.offset++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
      if (this.offset === this.samples.length) {
        this.port.postMessage(this.samples.buffer, [this.samples.buffer]);
        this.samples = new Int16Array(1024);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('astra-pcm', Pcm);
