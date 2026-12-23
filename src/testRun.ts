import { TEST_WINDOW, type StaticTest } from './sim';

export type TestPhase = 'checks' | 'armed' | 'countdown' | 'firing' | 'done';
export const SAFETY_CHECKS = ['The motor is clamped to the stand', 'Both sensors read zero', 'The igniter is fitted, with its leads disconnected', 'Everyone is at least 100 m away'];
const COUNTDOWN = 5;

/** Safety checks, arming, countdown and firing. Time only moves through `tick`. */
export class TestRun {
  phase: TestPhase = 'checks';
  readonly checked = SAFETY_CHECKS.map(() => false);
  /** Seconds from ignition. */
  clock = -COUNTDOWN;
  /** 1 is real time. */
  speed = 1;

  constructor(readonly test: StaticTest) {}

  get end() { return this.test.readings[this.test.readings.length - 1].time; }
  get ready() { return this.checked.every(Boolean); }

  check(index: number, on: boolean) {
    if (this.phase === 'checks') this.checked[index] = on;
  }
  arm() {
    if (this.phase === 'checks' && this.ready) this.phase = 'armed';
  }
  start() {
    if (this.phase !== 'armed') return;
    this.phase = 'countdown';
    this.clock = -COUNTDOWN;
  }
  /** Stops the countdown and makes the motor safe again. */
  hold() {
    if (this.phase !== 'countdown') return;
    this.phase = 'checks';
    this.checked.fill(false);
    this.clock = -COUNTDOWN;
  }
  replay(speed: number) {
    if (this.phase !== 'done') return;
    this.phase = 'firing';
    this.speed = speed;
    this.clock = -TEST_WINDOW.before;
  }
  tick(dt: number) {
    if (this.phase !== 'countdown' && this.phase !== 'firing') return;
    this.clock += dt * this.speed;
    if (this.phase === 'countdown' && this.clock >= 0) this.phase = 'firing';
    if (this.phase === 'firing' && this.clock >= this.end) {
      this.clock = this.end;
      this.phase = 'done';
    }
  }
}
