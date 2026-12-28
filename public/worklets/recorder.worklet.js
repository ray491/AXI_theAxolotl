class AxiPcmRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(2048);
    this._offset = 0;
    this._active = true;

    this.port.onmessage = (event) => {
      if (event.data === 'stop') {
        this._flush();
        this._active = false;
        this.port.postMessage({ type: 'stopped' });
      }
    };
  }

  _flush() {
    if (this._offset === 0) return;

    const samples = this._buffer.slice(0, this._offset);
    let sum = 0;
    for (let i = 0; i < samples.length; i += 1) {
      sum += samples[i] * samples[i];
    }

    this.port.postMessage(
      {
        type: 'chunk',
        samples,
        rms: Math.sqrt(sum / samples.length),
      },
      [samples.buffer],
    );

    this._offset = 0;
  }

  process(inputs) {
    if (!this._active) return true;

    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;

    let index = 0;
    while (index < channel.length) {
      const room = this._buffer.length - this._offset;
      const take = Math.min(room, channel.length - index);
      this._buffer.set(channel.subarray(index, index + take), this._offset);
      this._offset += take;
      index += take;

      if (this._offset === this._buffer.length) {
        this._flush();
      }
    }

    return true;
  }
}

registerProcessor('axi-pcm-recorder', AxiPcmRecorder);
