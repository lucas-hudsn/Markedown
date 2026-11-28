// Captures microphone audio as 16-bit PCM frames of 80 ms for Gradium speech-to-text.
class PcmCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const frame = (options.processorOptions && options.processorOptions.frame) || 1920;
    this.buf = new Int16Array(frame);
    this.n = 0;
    this.sum = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const s = Math.max(-1, Math.min(1, ch[i]));
      this.sum += s * s;
      this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.buf.length) {
        const out = this.buf.slice();
        this.port.postMessage({ pcm: out.buffer, level: Math.sqrt(this.sum / this.n) }, [out.buffer]);
        this.n = 0;
        this.sum = 0;
      }
    }
    return true;
  }
}
registerProcessor("pcm-capture", PcmCapture);
