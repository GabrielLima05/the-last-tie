import { clamp, lerp, smoothstep } from './MathUtils';
import { HORSE } from './Config';

/** Graus em semitons a partir de ré; um conjunto de acordes por estágio da história. */
const HARMONY: readonly (readonly (readonly number[])[])[] = [
  [[0, 7, 15], [-4, 3, 12], [-7, 5, 8], [-5, 2, 10]],
  [[3, 10, 19], [-4, 8, 15], [0, 7, 14], [-2, 5, 14]],
  [[3, 10, 14], [-2, 5, 17], [1, 8, 13], [0, 6, 15]],
];
const ROOT = 73.42;
const CHORD_SECONDS = 11;
const semitone = (n: number): number => ROOT * 2 ** (n / 12);

interface Voices {
  ctx: AudioContext;
  master: GainNode;
  dry: GainNode;
  wet: GainNode;
  noise: AudioBuffer;
  windFilter: BiquadFilterNode;
  windGain: GainNode;
  ropeA: OscillatorNode;
  ropeB: OscillatorNode;
  ropeGain: GainNode;
  ropeFilter: BiquadFilterNode;
}

/** Todo o som é sintetizado na hora com a Web Audio API; não há arquivos. */
export class AudioManager {
  stage = 0;
  private v: Voices | null = null;
  private volume = 0.8;
  private muted = false;
  private nextChord = 0;
  private chord = 0;
  private gust = 0;
  private lastCreak = 0;

  /** Precisa ser chamado dentro de um gesto do usuário. */
  unlock(): void {
    if (!this.v) this.v = this.build();
    if (this.v.ctx.state === 'suspended') void this.v.ctx.resume();
  }

  setVolume(volume: number, muted: boolean): void {
    this.volume = volume;
    this.muted = muted;
    if (this.v) this.v.master.gain.setTargetAtTime(this.level, this.v.ctx.currentTime, 0.05);
  }

  suspend(): void { if (this.v?.ctx.state === 'running') void this.v.ctx.suspend(); }
  resume(): void { if (this.v?.ctx.state === 'suspended') void this.v.ctx.resume(); }

  update(dt: number, speed: number, tension: number | null): void {
    const v = this.v;
    if (!v || v.ctx.state !== 'running') return;
    const now = v.ctx.currentTime;
    this.gust += dt;
    const k = clamp(Math.abs(speed) / HORSE.SPRINT_SPEED, 0, 1);
    const g = 0.5 + 0.5 * Math.sin(this.gust * 0.37) * Math.sin(this.gust * 0.23 + 1);
    v.windFilter.frequency.setTargetAtTime(lerp(240, 980, k) + g * 170, now, 0.25);
    v.windGain.gain.setTargetAtTime(0.05 + 0.05 * g + 0.2 * k * k, now, 0.25);

    const heat = tension === null ? 0 : clamp(tension / 100, 0, 1);
    v.ropeGain.gain.setTargetAtTime(tension === null ? 0 : 0.012 + 0.085 * smoothstep(0.3, 1, heat), now, 0.06);
    v.ropeA.frequency.setTargetAtTime(lerp(68, 235, heat * heat), now, 0.06);
    v.ropeB.frequency.setTargetAtTime(lerp(68.7, 243, heat * heat), now, 0.06);
    v.ropeFilter.frequency.setTargetAtTime(lerp(260, 2100, heat), now, 0.06);
    if (heat > 0.55 && now - this.lastCreak > lerp(0.6, 0.12, heat)) {
      this.lastCreak = now;
      this.burst(lerp(700, 1900, heat) * (0.8 + Math.random() * 0.4), 9, 0.07, 0.1 * heat, 0.15);
    }
    if (now > this.nextChord - 1) this.playChord(Math.max(now, this.nextChord));
  }

  // ---------------------------------------------------------------- efeitos

  hoof(strength: number, wet: boolean): void {
    const pitch = 0.88 + Math.random() * 0.24;
    this.tone(105 * pitch, 42, 0.1, 0.34 * strength, 'sine');
    this.burst(wet ? 1500 * pitch : 420 * pitch, wet ? 0.8 : 1.6, wet ? 0.16 : 0.055, (wet ? 0.22 : 0.26) * strength, 0.06);
  }

  lockOn(): void {
    this.tone(1174, 1172, 0.9, 0.075, 'sine', 0.6);
    this.tone(1760, 1757, 0.7, 0.045, 'sine', 0.6, 0.06);
  }

  throwLasso(): void { this.sweep(420, 2400, 0.34, 0.32); }

  drawBow(): void {
    this.sweep(300, 760, 0.5, 0.07);
    this.tone(92, 148, 0.42, 0.05, 'sawtooth', 0.1);
  }

  releaseBow(power: number): void {
    this.tone(330, 92, 0.16, 0.16 + 0.16 * power, 'triangle', 0.2);
    this.sweep(2600, 700, 0.26, 0.1 + 0.14 * power);
  }

  arrowHit(): void {
    this.tone(210, 74, 0.12, 0.42, 'triangle', 0.15);
    this.burst(1900, 1.6, 0.07, 0.3, 0.15);
  }

  inhale(): void { this.sweep(180, 1500, 0.95, 0.2); }

  spit(): void {
    this.sweep(1300, 190, 0.75, 0.42);
    this.tone(120, 46, 0.5, 0.32, 'sawtooth', 0.4);
  }

  explosion(near: number): void {
    this.tone(88, 26, 0.7, 0.75 * near, 'sine', 0.4);
    this.burst(320, 0.6, 0.45, 0.65 * near, 0.4);
    this.burst(1500, 0.7, 0.2, 0.22 * near, 0.3);
  }

  hurt(): void {
    this.tone(170, 62, 0.3, 0.4, 'sawtooth', 0.25);
    this.burst(620, 1.2, 0.14, 0.4, 0.2);
  }

  /** A criatura cedeu: duas notas que abrem o caminho do laço. */
  weakened(): void {
    this.tone(440, 438, 1.4, 0.1, 'sine', 0.7);
    this.tone(659, 656, 1.6, 0.09, 'sine', 0.7, 0.18);
  }

  latch(): void {
    this.tone(190, 70, 0.28, 0.45, 'triangle', 0.3);
    this.burst(1400, 2, 0.1, 0.35, 0.3);
    this.tone(587, 585, 1.2, 0.07, 'sine', 0.7, 0.04);
  }

  snapRope(): void {
    this.burst(2600, 0.7, 0.09, 0.75, 0.4);
    this.tone(720, 60, 0.36, 0.32, 'sawtooth', 0.4);
    this.tone(98, 48, 1.6, 0.2, 'sine', 0.6, 0.12);
  }

  impact(strength: number): void {
    this.tone(95, 34, 0.26, 0.65 * strength, 'sine', 0.2);
    this.burst(260, 0.8, 0.16, 0.55 * strength, 0.2);
  }

  jump(): void { this.sweep(260, 620, 0.22, 0.09); }
  land(): void { this.impact(0.5); }
  click(): void { this.tone(587, 580, 0.16, 0.05, 'sine', 0.4); }

  /** Grito de criatura: FM com queda de tom. */
  cry(pitch: number, loud: number): void {
    const v = this.v;
    if (!v || v.ctx.state !== 'running') return;
    const t = v.ctx.currentTime;
    const length = 0.85 + Math.random() * 0.4;
    const carrier = v.ctx.createOscillator();
    const mod = v.ctx.createOscillator();
    const depth = v.ctx.createGain();
    const filter = v.ctx.createBiquadFilter();
    const gain = v.ctx.createGain();
    carrier.type = 'sawtooth';
    carrier.frequency.setValueAtTime(420 * pitch, t);
    carrier.frequency.exponentialRampToValueAtTime(980 * pitch, t + 0.12);
    carrier.frequency.exponentialRampToValueAtTime(330 * pitch, t + length);
    mod.frequency.setValueAtTime(74 * pitch, t);
    mod.frequency.linearRampToValueAtTime(41 * pitch, t + length);
    depth.gain.setValueAtTime(230 * pitch, t);
    filter.type = 'bandpass';
    filter.frequency.value = 1250 * pitch;
    filter.Q.value = 1.1;
    this.envelope(gain, t, 0.05, length, 0.2 * loud);
    mod.connect(depth).connect(carrier.frequency);
    carrier.connect(filter).connect(gain);
    this.route(gain, 0.75);
    carrier.start(t);
    mod.start(t);
    carrier.stop(t + length + 0.1);
    mod.stop(t + length + 0.1);
  }

  /** Acorde grave e etéreo da entrega. */
  deliver(stage: number): void {
    const v = this.v;
    if (!v) return;
    const set = HARMONY[Math.min(stage, HARMONY.length - 1)]![0]!;
    for (const [i, n] of [-12, ...set, set[1]! + 12, set[2]! + 12].entries()) {
      this.pad(semitone(n), v.ctx.currentTime + i * 0.09, 0.5, 6.5, 0.12 / (1 + i * 0.22), i < 2 ? 'sawtooth' : 'triangle', 900);
    }
    this.tone(58, 27, 2.6, 0.8, 'sine', 0.4);
    this.sweep(180, 3200, 1.9, 0.14);
  }

  /** Murmúrio da entidade enquanto uma fala aparece. */
  voice(seconds: number): void {
    const v = this.v;
    if (!v || v.ctx.state !== 'running') return;
    const syllables = Math.min(12, Math.round(seconds * 2.6));
    let at = 0;
    for (let i = 0; i < syllables; i++) {
      const f = 62 + Math.random() * 26;
      this.pad(f, v.ctx.currentTime + at, 0.05, 0.3, 0.085, 'sawtooth', 380 + Math.random() * 520);
      this.pad(f * 1.503, v.ctx.currentTime + at, 0.05, 0.26, 0.04, 'square', 520 + Math.random() * 600);
      at += 0.17 + Math.random() * 0.22;
    }
  }

  dispose(): void {
    void this.v?.ctx.close();
    this.v = null;
  }

  // ---------------------------------------------------------------- síntese

  private get level(): number { return this.muted ? 0 : this.volume * this.volume; }

  private build(): Voices {
    const ctx = new AudioContext();
    const master = ctx.createGain();
    master.gain.value = this.level;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 8;
    master.connect(limiter).connect(ctx.destination);
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const reverb = ctx.createConvolver();
    reverb.buffer = this.impulse(ctx, 3.8);
    dry.connect(master);
    wet.connect(reverb).connect(master);

    const noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const windSource = ctx.createBufferSource();
    windSource.buffer = noise;
    windSource.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 260;
    windFilter.Q.value = 0.75;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSource.connect(windFilter).connect(windGain).connect(dry);
    windSource.start();

    const ropeA = ctx.createOscillator();
    const ropeB = ctx.createOscillator();
    ropeA.type = 'sawtooth';
    ropeB.type = 'triangle';
    const ropeFilter = ctx.createBiquadFilter();
    ropeFilter.type = 'lowpass';
    ropeFilter.Q.value = 5;
    const ropeGain = ctx.createGain();
    ropeGain.gain.value = 0;
    ropeA.connect(ropeFilter);
    ropeB.connect(ropeFilter);
    ropeFilter.connect(ropeGain).connect(dry);
    ropeA.start();
    ropeB.start();
    this.nextChord = ctx.currentTime + 0.4;
    return { ctx, master, dry, wet, noise, windFilter, windGain, ropeA, ropeB, ropeGain, ropeFilter };
  }

  private impulse(ctx: AudioContext, seconds: number): AudioBuffer {
    const n = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buffer.getChannelData(c);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        // A cauda escurece com o tempo, como em um vale aberto.
        low += (Math.random() * 2 - 1 - low) * lerp(0.7, 0.08, t);
        d[i] = low * (1 - t) ** 3.2;
      }
    }
    return buffer;
  }

  private envelope(gain: GainNode, t: number, attack: number, length: number, peak: number): void {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  }

  private route(node: AudioNode, send: number): void {
    const v = this.v!;
    node.connect(v.dry);
    if (send > 0) {
      const g = v.ctx.createGain();
      g.gain.value = send;
      node.connect(g).connect(v.wet);
    }
  }

  private tone(from: number, to: number, length: number, peak: number, type: OscillatorType, send = 0, delay = 0): void {
    const v = this.v;
    if (!v || v.ctx.state !== 'running') return;
    const t = v.ctx.currentTime + delay;
    const osc = v.ctx.createOscillator();
    const gain = v.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    this.envelope(gain, t, 0.006, length, peak);
    osc.connect(gain);
    this.route(gain, send);
    osc.start(t);
    osc.stop(t + length + 0.05);
  }

  private burst(frequency: number, q: number, length: number, peak: number, send: number): void {
    const v = this.v;
    if (!v || v.ctx.state !== 'running') return;
    const t = v.ctx.currentTime;
    const src = v.ctx.createBufferSource();
    const filter = v.ctx.createBiquadFilter();
    const gain = v.ctx.createGain();
    src.buffer = v.noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = q;
    this.envelope(gain, t, 0.003, length, peak);
    src.connect(filter).connect(gain);
    this.route(gain, send);
    src.start(t, Math.random() * 2, length + 0.05);
  }

  private sweep(from: number, to: number, length: number, peak: number): void {
    const v = this.v;
    if (!v || v.ctx.state !== 'running') return;
    const t = v.ctx.currentTime;
    const src = v.ctx.createBufferSource();
    const filter = v.ctx.createBiquadFilter();
    const gain = v.ctx.createGain();
    src.buffer = v.noise;
    src.loop = true;
    filter.type = 'bandpass';
    filter.Q.value = 2.2;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + length * 0.7);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + length * 0.55);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    src.connect(filter).connect(gain);
    this.route(gain, 0.25);
    src.start(t);
    src.stop(t + length + 0.05);
  }

  private pad(frequency: number, at: number, attack: number, length: number, peak: number, type: OscillatorType, cutoff: number): void {
    const v = this.v;
    if (!v) return;
    const filter = v.ctx.createBiquadFilter();
    const gain = v.ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff * 0.4, at);
    filter.frequency.linearRampToValueAtTime(cutoff, at + length * 0.45);
    filter.frequency.linearRampToValueAtTime(cutoff * 0.35, at + length);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, at + attack);
    gain.gain.setValueAtTime(peak, at + Math.max(attack, length * 0.5));
    gain.gain.linearRampToValueAtTime(0, at + length);
    for (const detune of [-5, 6]) {
      const osc = v.ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = frequency;
      osc.detune.value = detune;
      osc.connect(filter);
      osc.start(at);
      osc.stop(at + length + 0.1);
    }
    filter.connect(gain);
    this.route(gain, 0.7);
  }

  private playChord(at: number): void {
    const set = HARMONY[Math.min(this.stage, HARMONY.length - 1)]!;
    const notes = set[this.chord % set.length]!;
    const long = CHORD_SECONDS + 4;
    this.pad(semitone(notes[0]! - 12), at, 3.5, long, 0.075, 'triangle', 420);
    notes.forEach((n, i) => this.pad(semitone(n), at + i * 0.5, 4, long - i, 0.03, 'sawtooth', 620 + this.stage * 130));
    // Notas soltas, distantes, como um instrumento de cordas ao longe.
    if (this.chord % 2 === 1 || this.stage > 0) {
      const count = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < count; i++) {
        const n = notes[Math.floor(Math.random() * notes.length)]! + 24;
        this.pad(semitone(n), at + 2.5 + i * (1.6 + Math.random()), 0.09, 3.2, 0.022, 'triangle', 1900);
      }
    }
    this.chord++;
    this.nextChord = at + CHORD_SECONDS;
  }
}
