/** Sounds made in code, so there is nothing to download. Silent until the visitor turns them on. */
export class Sound {
  private context: AudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private roarGain!: GainNode;
  private windGain!: GainNode;
  private hidden = false;
  on = false;

  /** Call from a click: browsers only allow sound after one. */
  setOn(on: boolean) {
    this.on = on;
    if (on && !this.context) this.build();
    this.out?.gain.setTargetAtTime(on ? 0.5 : 0, this.context!.currentTime, 0.03);
    this.apply();
  }

  /** Pauses while the simulator is out of sight, or the motor would drone on. */
  setHidden(hidden: boolean) {
    this.hidden = hidden;
    this.apply();
  }

  /** Motor noise, 0 to 1. */
  roar(level: number) { this.fade(this.roarGain, level); }
  /** Air rushing past, 0 to 1. */
  wind(level: number) { this.fade(this.windGain, level * 0.35); }
  quiet() { this.roar(0); this.wind(0); }

  beep(high = false) { this.tone(high ? 1320 : 880, high ? 0.45 : 0.12, 0.16); }
  ping() { this.tone(1480, 0.5, 0.12); }
  click() { this.burstOf(2600, 0.05, 0.5); this.tone(320, 0.07, 0.2); }
  /** Parachute filling with air. */
  pop() { this.burstOf(700, 0.35, 0.9); }
  thud() { this.burstOf(180, 0.3, 1.6); this.tone(62, 0.25, 0.5); }
  splash() { this.burstOf(1500, 0.7, 0.5); }
  bang() { this.burstOf(300, 1.4, 2.4); this.tone(48, 0.6, 0.7); }

  dispose() {
    void this.context?.close();
    this.context = null;
    this.on = false;
  }

  private get ready() { return this.on && !this.hidden && !!this.context; }

  private apply() {
    if (!this.context) return;
    void (this.on && !this.hidden ? this.context.resume() : this.context.suspend()).catch(() => {});
  }

  private build() {
    const context = this.context = new AudioContext();
    this.out = new GainNode(context, { gain: 0 });
    // Keeps a loud moment from distorting.
    this.out.connect(new DynamicsCompressorNode(context, { threshold: -14, ratio: 6 })).connect(context.destination);
    this.noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const loop = (filters: BiquadFilterOptions[]) => {
      const gain = new GainNode(context, { gain: 0 });
      for (const options of filters) {
        const source = new AudioBufferSourceNode(context, { buffer: this.noise, loop: true });
        source.connect(new BiquadFilterNode(context, options)).connect(gain);
        source.start(0, Math.random());
      }
      gain.connect(this.out);
      return gain;
    };
    this.roarGain = loop([{ type: 'lowpass', frequency: 170, Q: 0.8 }, { type: 'lowpass', frequency: 170 }, { type: 'bandpass', frequency: 750, Q: 0.4 }]);
    this.windGain = loop([{ type: 'bandpass', frequency: 480, Q: 0.7 }]);
  }

  private fade(gain: GainNode | undefined, level: number) {
    if (this.context && gain) gain.gain.setTargetAtTime(Math.min(1, Math.max(0, level)), this.context.currentTime, 0.06);
  }

  private tone(frequency: number, seconds: number, level: number) {
    if (!this.ready) return;
    const context = this.context!, now = context.currentTime;
    const source = new OscillatorNode(context, { frequency });
    source.connect(this.envelope(seconds, level));
    source.start(now);
    source.stop(now + seconds);
  }

  private burstOf(frequency: number, seconds: number, level: number) {
    if (!this.ready) return;
    const context = this.context!, now = context.currentTime;
    const source = new AudioBufferSourceNode(context, { buffer: this.noise });
    source.connect(new BiquadFilterNode(context, { type: 'lowpass', frequency })).connect(this.envelope(seconds, level));
    source.start(now, Math.random());
    source.stop(now + seconds);
  }

  private envelope(seconds: number, level: number) {
    const now = this.context!.currentTime;
    const gain = new GainNode(this.context!, { gain: 0 });
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
    gain.connect(this.out);
    return gain;
  }
}
