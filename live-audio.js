class LiveAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(Math.ceil(sampleRate * 12));
    this.length = 0;
    this.quietFrames = 0;
    this.hasAudio = false;
    this.active = true;
    this.epoch = 0;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'clear') {
        this.epoch = data.epoch;
        this.resetBuffer();
        return;
      }
      this.active = false;
      this.sendAudio();
      this.port.postMessage({ type: 'end' });
    };
  }

  sendAudio() {
    if (this.hasAudio) {
      const samples = this.buffer.slice(0, this.length);
      this.port.postMessage({ type: 'audio', samples, epoch: this.epoch }, [samples.buffer]);
    }
    this.resetBuffer();
  }

  resetBuffer() {
    this.length = 0;
    this.quietFrames = 0;
    this.hasAudio = false;
  }

  process(inputs) {
    if (!this.active) return false;
    const frame = inputs[0][0];
    if (!frame) return true;

    if (this.length + frame.length > this.buffer.length) this.sendAudio();
    this.buffer.set(frame, this.length);
    this.length += frame.length;

    if (frame.some(sample => Math.abs(sample) > 0.003)) {
      this.hasAudio = true;
      this.quietFrames = 0;
    } else {
      this.quietFrames += frame.length;
    }

    // Prefer a pause after six seconds, and cap continuous speech at twelve seconds.
    if (this.length >= sampleRate * 6 && this.quietFrames >= sampleRate * 0.35) {
      this.sendAudio();
    }
    return true;
  }
}

registerProcessor('live-audio', LiveAudioProcessor);
