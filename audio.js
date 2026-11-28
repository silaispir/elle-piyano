// Small Web Audio piano-like synth with a touch of reverb and an analyser for the waveform.
export class Piano {
  constructor() {
    this.ctx = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;

    const conv = ctx.createConvolver();
    conv.buffer = this.impulse(2.4);
    const wet = ctx.createGain();
    wet.gain.value = 0.22;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;

    this.master.connect(comp);
    this.master.connect(conv);
    conv.connect(wet);
    wet.connect(comp);
    comp.connect(this.analyser);
    this.analyser.connect(ctx.destination);
  }

  impulse(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return buf;
  }

  play(midi, seconds = 1.2, velocity = 0.8) {
    this.ensure();
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const f = 440 * Math.pow(2, (midi - 69) / 12);

    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(velocity * 0.45, t + 0.006);
    out.gain.exponentialRampToValueAtTime(velocity * 0.16, t + 0.28);
    out.gain.exponentialRampToValueAtTime(0.0001, t + seconds + 0.9);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(14000, f * 9), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(500, f * 2.2), t + 1.1);
    lp.connect(out);
    out.connect(this.master);

    const partials = [
      [1, 1, 'triangle', 0],
      [1, 0.35, 'sine', 4],
      [2, 0.32, 'sine', 0],
      [3, 0.12, 'sine', 0],
      [4, 0.05, 'sine', 0],
    ];
    for (const [mult, gain, type, detune] of partials) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f * mult;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g);
      g.connect(lp);
      o.start(t);
      o.stop(t + seconds + 1);
    }
  }
}
