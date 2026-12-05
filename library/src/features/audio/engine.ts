/**
 * Procedural ambience engine (Web Audio API).
 *
 * Every sound is synthesised at runtime from noise and oscillators, so there is
 * nothing to license and nothing to download. Each season layer becomes a small
 * node graph; seasons cross-fade by ramping layer gains. Event-like sounds (bird
 * chirps, rain drops, thunder) are scheduled at random intervals, so there is no
 * fixed loop to notice.
 *
 * The engine never starts itself: `start()` must be called from a user gesture.
 */
import type { AudioLayer, AudioLayerKind } from "@/domain/seasons/config";

type LayerHandle = {
  id: string;
  kind: AudioLayerKind;
  gain: GainNode;
  stop: () => void;
  /** Called by the scheduler ~10×/s for event-based sounds. */
  tick?: (now: number) => void;
};

/** Loudest a single thunder roll may get, relative to the ambience bus. */
const THUNDER_MAX = 0.45;
const FADE_SECONDS = 4;

export class AmbienceEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private ambience!: GainNode;
  private duck!: GainNode;
  private ui!: GainNode;
  private compressor!: DynamicsCompressorNode;
  private noise: { pink: AudioBuffer; brown: AudioBuffer; white: AudioBuffer } | null = null;
  private layers = new Map<string, LayerHandle>();
  private retiring = new Set<LayerHandle>();
  private timer: number | null = null;
  private lastLightning = -Infinity;
  private recordings = new Map<string, string>();

  get running() {
    return this.ctx?.state === "running";
  }

  /** Must be called from a user gesture (click / key press). */
  async start(): Promise<boolean> {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return false;
      this.ctx = new Ctor({ latencyHint: "playback" });
      this.compressor = this.ctx.createDynamicsCompressor();
      // Gentle limiter: keeps any sudden sound (thunder) from jumping out.
      this.compressor.threshold.value = -18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.01;
      this.compressor.release.value = 0.4;
      this.master = this.ctx.createGain();
      this.ambience = this.ctx.createGain();
      this.duck = this.ctx.createGain();
      this.ui = this.ctx.createGain();
      this.ambience.connect(this.duck).connect(this.compressor).connect(this.master);
      this.ui.connect(this.master);
      this.master.connect(this.ctx.destination);
      this.noise = this.makeNoise();
      window.addEventListener("ll:lightning", this.onLightning);
    }
    if (this.ctx.state !== "running") await this.ctx.resume();
    this.timer ??= window.setInterval(() => this.schedule(), 100);
    return this.ctx.state === "running";
  }

  async suspend() {
    if (!this.ctx) return;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    await this.ctx.suspend();
  }

  dispose() {
    window.removeEventListener("ll:lightning", this.onLightning);
    if (this.timer !== null) window.clearInterval(this.timer);
    this.layers.forEach((l) => l.stop());
    this.layers.clear();
    void this.ctx?.close();
    this.ctx = null;
  }

  /** Licensed recordings (layer id → URL) replace the synthesised version of that layer. */
  setRecordings(map: Record<string, string>) {
    this.recordings = new Map(Object.entries(map));
  }

  setMuted(muted: boolean) {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, muted ? 0.015 : 0.2);
  }

  /** 0..1 */
  setAmbienceVolume(v: number) {
    if (!this.ctx) return;
    // Perceptual curve so the slider feels linear.
    this.ambience.gain.setTargetAtTime(Math.pow(Math.max(0, Math.min(1, v)), 2) * 0.9, this.ctx.currentTime, 0.15);
  }

  /** 0..1 */
  setUiVolume(v: number) {
    if (!this.ctx) return;
    this.ui.gain.setTargetAtTime(Math.pow(Math.max(0, Math.min(1, v)), 2), this.ctx.currentTime, 0.05);
  }

  /** Lower the ambience (e.g. while reading) without changing the user's volume setting. */
  setDucked(ducked: boolean) {
    if (!this.ctx) return;
    this.duck.gain.setTargetAtTime(ducked ? 0.3 : 1, this.ctx.currentTime, 0.8);
  }

  /** Cross-fade to a new set of layers. Layers with the same id+kind are kept and re-levelled. */
  setLayers(layers: readonly AudioLayer[]) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const wanted = new Map(layers.map((l) => [`${l.id}:${l.kind}`, l]));
    for (const [key, handle] of this.layers) {
      if (!wanted.has(key)) {
        handle.gain.gain.cancelScheduledValues(now);
        handle.gain.gain.setValueAtTime(handle.gain.gain.value, now);
        handle.gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
        this.layers.delete(key);
        this.retiring.add(handle);
        window.setTimeout(() => {
          handle.stop();
          this.retiring.delete(handle);
        }, FADE_SECONDS * 1000 + 200);
      }
    }
    for (const [key, layer] of wanted) {
      let handle = this.layers.get(key);
      if (!handle) {
        handle = this.recordings.has(layer.id) ? this.buildRecording(layer) : this.build(layer);
        this.layers.set(key, handle);
        handle.gain.gain.setValueAtTime(0, now);
      }
      handle.gain.gain.cancelScheduledValues(now);
      handle.gain.gain.setValueAtTime(handle.gain.gain.value, now);
      handle.gain.gain.linearRampToValueAtTime(layer.gain, now + FADE_SECONDS);
    }
  }

  /** Short, soft page-turn swish on the UI bus. */
  playPageTurn() {
    if (!this.ctx || !this.noise || this.ctx.state !== "running") return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise.white;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(1800, t);
    bp.frequency.exponentialRampToValueAtTime(4500, t + 0.18);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    src.connect(bp).connect(g).connect(this.ui);
    src.start(t, Math.random() * 2);
    src.stop(t + 0.3);
  }

  /* ------------------------------------------------------------ internals */

  private onLightning = () => {
    const thunder = [...this.layers.values()].find((l) => l.kind === "thunder");
    if (!thunder || !this.ctx) return;
    this.lastLightning = this.ctx.currentTime;
    // Sound travels slower than light: a few seconds' delay feels "distant".
    this.thunderRoll(thunder.gain, this.ctx.currentTime + 1.5 + Math.random() * 2.5);
  };

  private schedule() {
    if (!this.ctx || this.ctx.state !== "running") return;
    const now = this.ctx.currentTime;
    this.layers.forEach((l) => l.tick?.(now));
  }

  private makeNoise() {
    const ctx = this.ctx!;
    // Different (non-multiple) lengths so mixed loops don't line up audibly.
    const make = (seconds: number, color: "white" | "pink" | "brown") => {
      const len = Math.floor(ctx.sampleRate * seconds);
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          if (color === "white") d[i] = w * 0.5;
          else if (color === "pink") {
            b0 = 0.99886 * b0 + w * 0.0555179;
            b1 = 0.99332 * b1 + w * 0.0750759;
            b2 = 0.969 * b2 + w * 0.153852;
            b3 = 0.8665 * b3 + w * 0.3104856;
            b4 = 0.55 * b4 + w * 0.5329522;
            b5 = -0.7616 * b5 - w * 0.016898;
            d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
            b6 = w * 0.115926;
          } else {
            last = (last + 0.02 * w) / 1.02;
            d[i] = last * 3.5;
          }
        }
        // Cross-fade the loop seam.
        const fade = Math.floor(ctx.sampleRate * 0.05);
        for (let i = 0; i < fade; i++) {
          const k = i / fade;
          d[i] = d[i] * k + d[len - fade + i] * (1 - k);
        }
      }
      return buf;
    };
    return { white: make(5.3, "white"), pink: make(7.9, "pink"), brown: make(11.3, "brown") };
  }

  private loop(buffer: AudioBuffer) {
    const src = this.ctx!.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = buffer.duration - 0.05;
    src.start(0, Math.random() * buffer.duration * 0.9);
    return src;
  }

  private lfo(freq: number, depth: number, target: AudioParam) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = depth;
    osc.connect(g).connect(target);
    osc.start();
    return osc;
  }

  private panner(pan: number) {
    const p = this.ctx!.createStereoPanner();
    p.pan.value = pan;
    return p;
  }

  private build(layer: AudioLayer): LayerHandle {
    const ctx = this.ctx!;
    const n = this.noise!;
    const out = ctx.createGain();
    out.connect(this.ambience);
    const stops: (() => void)[] = [];
    const track = <T extends AudioScheduledSourceNode>(node: T) => {
      stops.push(() => {
        try {
          node.stop();
        } catch {
          /* already stopped */
        }
      });
      return node;
    };
    let tick: LayerHandle["tick"];
    let next = 0;

    switch (layer.kind) {
      case "rain": {
        const src = track(this.loop(n.pink));
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 450;
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 6500;
        const body = ctx.createGain();
        body.gain.value = 0.7;
        track(this.lfo(0.07, 0.12, body.gain));
        src.connect(hp).connect(lp).connect(body).connect(out);
        // Individual drops on the window, randomly placed in the stereo field.
        tick = (now) => {
          if (now < next) return;
          next = now + 0.03 + Math.random() * 0.12;
          const s = ctx.createBufferSource();
          s.buffer = n.white;
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.value = 2500 + Math.random() * 4000;
          bp.Q.value = 6;
          const g = ctx.createGain();
          const peak = 0.05 + Math.random() * 0.08;
          g.gain.setValueAtTime(peak, now);
          g.gain.exponentialRampToValueAtTime(0.0005, now + 0.05);
          s.connect(bp).connect(g).connect(this.panner(Math.random() * 1.6 - 0.8)).connect(out);
          s.start(now, Math.random() * 4);
          s.stop(now + 0.06);
        };
        break;
      }
      case "wind": {
        const src = track(this.loop(n.brown));
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 380;
        bp.Q.value = 0.6;
        track(this.lfo(0.05, 180, bp.frequency));
        const gust = ctx.createGain();
        gust.gain.value = 0.55;
        track(this.lfo(0.11, 0.25, gust.gain));
        track(this.lfo(0.031, 0.15, gust.gain));
        src.connect(bp).connect(gust).connect(out);
        break;
      }
      case "thunder": {
        // Purely event-driven; also rolls on its own when no lightning is visible (2D mode).
        next = ctx.currentTime + 10 + Math.random() * 20;
        tick = (now) => {
          if (now < next) return;
          next = now + 25 + Math.random() * 40;
          if (now - this.lastLightning > 20) this.thunderRoll(out, now);
        };
        break;
      }
      case "birds": {
        tick = (now) => {
          if (now < next) return;
          next = now + 1.2 + Math.random() * 4;
          this.birdPhrase(out, now, 0.12, Math.random() * 1.6 - 0.8);
        };
        break;
      }
      case "water": {
        const src = track(this.loop(n.pink));
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 1200;
        bp.Q.value = 0.9;
        track(this.lfo(0.9, 300, bp.frequency));
        const g = ctx.createGain();
        g.gain.value = 0.6;
        src.connect(bp).connect(g).connect(out);
        tick = (now) => {
          if (now < next) return;
          next = now + 0.08 + Math.random() * 0.35;
          // A bubble: a short sine whose pitch rises quickly.
          const o = ctx.createOscillator();
          const f = 400 + Math.random() * 700;
          o.frequency.setValueAtTime(f, now);
          o.frequency.exponentialRampToValueAtTime(f * 2.2, now + 0.04);
          const eg = ctx.createGain();
          eg.gain.setValueAtTime(0.0001, now);
          eg.gain.exponentialRampToValueAtTime(0.03, now + 0.005);
          eg.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
          o.connect(eg).connect(this.panner(Math.random() * 1.2 - 0.6)).connect(out);
          o.start(now);
          o.stop(now + 0.07);
        };
        break;
      }
      case "leaves": {
        tick = (now) => {
          if (now < next) return;
          next = now + 0.4 + Math.random() * 1.8;
          const s = ctx.createBufferSource();
          s.buffer = n.white;
          const hp = ctx.createBiquadFilter();
          hp.type = "highpass";
          hp.frequency.value = 2200 + Math.random() * 1500;
          const g = ctx.createGain();
          const dur = 0.4 + Math.random() * 1.2;
          g.gain.setValueAtTime(0, now);
          g.gain.linearRampToValueAtTime(0.06 + Math.random() * 0.05, now + dur * 0.4);
          g.gain.linearRampToValueAtTime(0, now + dur);
          s.connect(hp).connect(g).connect(this.panner(Math.random() * 1.8 - 0.9)).connect(out);
          s.start(now, Math.random() * 4);
          s.stop(now + dur + 0.05);
        };
        break;
      }
      case "crickets": {
        const crickets = [
          { pan: -0.6, freq: 4400, rate: 0.9, next: 0 },
          { pan: 0.5, freq: 4900, rate: 1.3, next: 0.4 },
        ];
        tick = (now) => {
          for (const c of crickets) {
            if (now < c.next) continue;
            c.next = now + c.rate + Math.random() * 0.6;
            for (let k = 0; k < 3; k++) {
              const t0 = now + k * 0.055;
              const o = ctx.createOscillator();
              o.frequency.value = c.freq;
              const g = ctx.createGain();
              g.gain.setValueAtTime(0.0001, t0);
              g.gain.exponentialRampToValueAtTime(0.025, t0 + 0.008);
              g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.04);
              o.connect(g).connect(this.panner(c.pan)).connect(out);
              o.start(t0);
              o.stop(t0 + 0.05);
            }
          }
        };
        break;
      }
      case "garden": {
        const src = track(this.loop(n.pink));
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 900;
        const g = ctx.createGain();
        g.gain.value = 0.35;
        src.connect(lp).connect(g).connect(out);
        tick = (now) => {
          if (now < next) return;
          next = now + 4 + Math.random() * 7;
          this.birdPhrase(out, now, 0.05, Math.random() * 1.8 - 0.9); // distant bird
        };
        break;
      }
    }

    return {
      id: layer.id,
      kind: layer.kind,
      gain: out,
      tick,
      stop: () => {
        stops.forEach((s) => s());
        out.disconnect();
      },
    };
  }

  private buildRecording(layer: AudioLayer): LayerHandle {
    const ctx = this.ctx!;
    const out = ctx.createGain();
    out.connect(this.ambience);
    const el = new Audio(this.recordings.get(layer.id));
    el.loop = true;
    el.crossOrigin = "use-credentials";
    const src = ctx.createMediaElementSource(el);
    src.connect(out);
    void el.play().catch(() => undefined);
    return {
      id: layer.id,
      kind: layer.kind,
      gain: out,
      stop: () => {
        el.pause();
        el.src = "";
        out.disconnect();
      },
    };
  }

  private birdPhrase(out: AudioNode, now: number, level: number, pan: number) {
    const ctx = this.ctx!;
    const p = this.panner(pan);
    p.connect(out);
    const notes = 2 + Math.floor(Math.random() * 5);
    const base = 2200 + Math.random() * 1800;
    let t = now;
    for (let i = 0; i < notes; i++) {
      const o = ctx.createOscillator();
      o.type = "sine";
      const f0 = base * (0.9 + Math.random() * 0.3);
      const dur = 0.05 + Math.random() * 0.1;
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f0 * (Math.random() > 0.5 ? 1.5 : 0.7), t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(p);
      o.start(t);
      o.stop(t + dur + 0.02);
      t += dur + 0.03 + Math.random() * 0.08;
    }
  }

  private thunderRoll(out: AudioNode, at: number) {
    const ctx = this.ctx!;
    const n = this.noise!;
    const s = ctx.createBufferSource();
    s.buffer = n.brown;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(260, at);
    lp.frequency.exponentialRampToValueAtTime(90, at + 5);
    const g = ctx.createGain();
    const peak = THUNDER_MAX * (0.5 + Math.random() * 0.5);
    // Slow attack: distant thunder rumbles in rather than cracking.
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + 0.6);
    g.gain.exponentialRampToValueAtTime(peak * 0.5, at + 1.6);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 6);
    s.connect(lp).connect(g).connect(this.panner(Math.random() * 1.2 - 0.6)).connect(out);
    s.start(at, Math.random() * 4);
    s.stop(at + 6.2);
  }
}
