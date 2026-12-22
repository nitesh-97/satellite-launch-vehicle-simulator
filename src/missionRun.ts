import type { DamConfig } from './config/dam';
import { sound, type PicosatDescent, type Sounding } from './sim';

export type MissionPhase = 'ready' | 'descending' | 'drifting' | 'surveyed' | 'combining' | 'combined';

/** Metres above the water where the mission picks up the Picosat's descent. */
const START = 60;
/** The breeze carries the Picosat 300 m in 10 minutes, shown 30 times faster. */
export const DRIFT = { seconds: 600, speedUp: 30, every: 10 };
const COMBINE = 3.5; // seconds to show the other survey lines

/** Steps through the Picosat's landing, its drift and the combined survey. */
export class MissionRun {
  phase: MissionPhase = 'ready';
  /** Seconds in this phase, in real or sped-up time as shown. */
  clock = 0;
  readonly readings: Sounding[];
  private readonly from: number;

  /** `descent` is null when the rocket never released the Picosat. */
  constructor(dam: DamConfig, readonly descent: PicosatDescent | null) {
    this.readings = Array.from({ length: DRIFT.seconds / DRIFT.every + 1 }, (_, i) => {
      const { u, x } = driftAt(i * DRIFT.every);
      return sound(dam, 2000, u, x, i + 1);
    });
    const start = descent?.samples.find((s) => s.altitude <= START);
    this.from = start?.time ?? 0;
  }

  start() {
    if (!this.descent) return;
    this.go('descending');
  }

  /** Brings in the other survey lines. Allowed at any time, so visitors can go straight to the results. */
  combine() { this.go('combining'); }

  tick(dt: number) {
    this.clock += dt * (this.phase === 'drifting' ? DRIFT.speedUp : 1);
    if (this.phase === 'descending' && this.altitude === 0) this.go('drifting');
    else if (this.phase === 'drifting' && this.clock >= DRIFT.seconds) this.go('surveyed');
    else if (this.phase === 'combining' && this.clock >= COMBINE) this.go('combined');
  }

  /** Metres above the water. */
  get altitude() {
    if (this.phase === 'ready') return START;
    if (this.phase !== 'descending' || !this.descent) return 0;
    const { samples } = this.descent;
    const time = this.from + this.clock;
    const i = samples.findIndex((s) => s.time >= time);
    if (i < 0) return 0;
    if (i === 0) return samples[0].altitude;
    const a = samples[i - 1], b = samples[i];
    return a.altitude + ((b.altitude - a.altitude) * (time - a.time)) / (b.time - a.time);
  }

  /** Seconds of drift so far. */
  get drifted() {
    if (this.phase === 'ready' || this.phase === 'descending') return 0;
    return this.phase === 'drifting' ? this.clock : DRIFT.seconds;
  }

  get position() { return driftAt(this.drifted); }

  /** Readings taken so far. */
  get taken() {
    if (this.phase === 'ready' || this.phase === 'descending') return 0;
    return Math.min(this.readings.length, Math.floor(this.drifted / DRIFT.every) + 1);
  }

  /** Share of the other survey lines shown, 0 to 1. */
  get combined() {
    if (this.phase === 'combined') return 1;
    return this.phase === 'combining' ? Math.min(1, this.clock / (COMBINE * 0.8)) : 0;
  }

  private go(phase: MissionPhase) {
    this.phase = phase;
    this.clock = 0;
  }
}

/** Where the Picosat is after drifting for some seconds. */
function driftAt(seconds: number) {
  const t = seconds / DRIFT.seconds;
  return { u: 760 - 230 * t, x: 720 + 195 * t + 9 * Math.sin(t * 9) };
}
