import type { DamConfig } from './config/dam';
import { LAUNCH_SITE, downwind } from './config/site';
import { BREEZE, LEEWAY, barometerHeight, bedAt, pressureAt, sound, jitter, type CanSatDescent, type Sounding } from './sim';

export type MissionPhase = 'ready' | 'descending' | 'drifting' | 'surveyed' | 'combining' | 'combined';

/** Metres above the water where the mission picks up the CanSat's descent. */
const START = 60;
/** Afloat, the CanSat moves only 36 m in 10 minutes, shown 30 times faster. */
export const DRIFT = { seconds: 600, speedUp: 30, every: 10, speed: BREEZE * LEEWAY };
/** The water is too shallow for the sonar closer to the shore than this, metres. */
const SHALLOWS = 15;
/** Barometer error, Pa: a steady part and a random part. About 0.3 m and 0.5 m of height. */
const BAROMETER = { offset: 4, noise: 6 };
const COMBINE = 3.5; // seconds to show the other survey lines

/** A CanSat average beside the official value, metres. */
export interface DataCheck { measured: number; official: number; limit: number }

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** Steps through the CanSat's landing, its drift and the reservoir's boat survey. */
export class MissionRun {
  phase: MissionPhase = 'ready';
  /** Seconds in this phase, in real or sped-up time as shown. */
  clock = 0;
  readonly readings: Sounding[];
  /** The mission's success check: do the CanSat's readings agree with the official ones? */
  readonly check: { level: DataCheck; depth: DataCheck; passed: boolean };
  private readonly from: number;

  /** The descent, if it ends on the water. */
  readonly descent: CanSatDescent | null;
  /** True when the breeze did not carry the CanSat as far as the water. */
  readonly ashore: boolean;

  /**
   * `descent` is null when the rocket never released the CanSat. `reach` is how far from the pad it
   * lands: the same drift as in the Launch stage.
   */
  constructor(dam: DamConfig, descent: CanSatDescent | null, readonly reach = descent ? descent.duration * BREEZE : 0) {
    this.ashore = !!descent && reach < LAUNCH_SITE.shore + SHALLOWS;
    this.descent = this.ashore ? null : descent;
    this.readings = Array.from({ length: DRIFT.seconds / DRIFT.every + 1 }, (_, i) => {
      const { u, x } = downwind(reach + i * DRIFT.every * DRIFT.speed);
      return sound(dam, 2000, u, x, i + 1);
    });
    const pad = dam.surveyLevel + LAUNCH_SITE.above, padPressure = pressureAt(pad);
    const level = {
      measured: mean(this.readings.map((_, i) =>
        pad + barometerHeight(pressureAt(dam.surveyLevel) + BAROMETER.offset + BAROMETER.noise * jitter(500 + i), padPressure))),
      official: dam.surveyLevel, limit: 1,
    };
    const depth = {
      measured: mean(this.readings.map((r) => r.depth)),
      official: mean(this.readings.map((r) => dam.surveyLevel - bedAt(dam, 2000, r.u, r.x))), limit: 0.3,
    };
    this.check = { level, depth, passed: [level, depth].every((c) => Math.abs(c.measured - c.official) <= c.limit) };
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

  get position() {
    if (!this.descent) return downwind(this.reach);
    // Still in the air, the breeze has some way left to carry it.
    const left = this.phase === 'ready' || this.phase === 'descending'
      ? Math.max(0, this.descent.duration - this.from - (this.phase === 'ready' ? 0 : this.clock)) : 0;
    return downwind(this.reach - left * BREEZE + this.drifted * DRIFT.speed);
  }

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
