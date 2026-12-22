import type { Assessment } from './assess';
import type { SliderKey } from './design';
import { batteryAt, driftAt, flightAt, signalAt, type FlightResult } from './sim';

export type LaunchPhase = 'ready' | 'countdown' | 'flying' | 'done';
export type FlightStage = 'Ready' | 'Countdown' | 'Powered' | 'Coast' | 'Apogee' | 'Drogue' | 'Main' | 'Landed' | 'On the pad';
const COUNTDOWN = 5;
/** Extra time after landing for the rocket to settle, seconds. */
const SETTLE = 2.5;
/** Seconds on battery before ignition. */
const WARM_UP = 60;

/** Countdown and flight playback. Time only moves through `tick`. */
export class LaunchRun {
  phase: LaunchPhase = 'ready';
  /** Seconds from ignition. */
  clock = -COUNTDOWN;
  speed: 1 | 4 = 1;

  constructor(readonly flight: FlightResult, private readonly burnTime: number) {}

  /** False when the motor bursts or cannot lift the rocket. */
  get flies() { return this.flight.events.apogee !== null; }
  get end() {
    if (this.flies) return this.flight.duration + SETTLE;
    return this.flight.problems.includes('motor-burst') ? 2 : this.burnTime + 1;
  }
  /** Fast playback is offered once the rocket is coming down. */
  get canSpeedUp() {
    return this.phase === 'flying' && this.flies && this.clock >= this.flight.events.apogee!;
  }

  start() {
    if (this.phase === 'countdown' || this.phase === 'flying') return;
    this.phase = 'countdown';
    this.clock = -COUNTDOWN;
    this.speed = 1;
  }
  hold() {
    if (this.phase !== 'countdown') return;
    this.phase = 'ready';
    this.clock = -COUNTDOWN;
  }
  /** Plays the flight again without the countdown. */
  replay() {
    if (this.phase !== 'done') return;
    this.phase = 'flying';
    this.clock = 0;
    this.speed = 1;
  }
  setSpeed(speed: 1 | 4) {
    if (speed === 1 || this.canSpeedUp) this.speed = speed;
  }
  skip() {
    if (this.phase === 'flying') this.finish();
  }
  tick(dt: number) {
    if (this.phase !== 'countdown' && this.phase !== 'flying') return;
    this.clock += dt * this.speed;
    if (this.phase === 'countdown' && this.clock >= 0) this.phase = 'flying';
    if (this.phase === 'flying' && this.clock >= this.end) this.finish();
  }

  /** What the ground station shows now. */
  telemetry() {
    const { flight, clock, phase } = this;
    const time = Math.max(0, clock);
    const { altitude, speed, acceleration, phase: leg } = flightAt(flight, time);
    const distance = driftAt(flight, time);
    const { apogee } = flight.events;
    let stage: FlightStage;
    if (phase === 'ready') stage = 'Ready';
    else if (phase === 'countdown') stage = 'Countdown';
    else if (!this.flies) stage = 'On the pad';
    else if (time >= flight.duration) stage = 'Landed';
    else if (time >= apogee! && time < apogee! + 1) stage = 'Apogee';
    else stage = ({ powered: 'Powered', coast: 'Coast', drogue: 'Drogue', main: 'Main', landed: 'Landed' } as const)[leg];
    const moving = clock > 0;
    return {
      stage, altitude, distance,
      speed: moving ? speed : 0,
      acceleration: moving ? acceleration : 0,
      battery: batteryAt(WARM_UP + time),
      signal: signalAt(Math.hypot(altitude, distance)),
    };
  }

  private finish() {
    this.clock = this.end;
    this.phase = 'done';
  }
}

export interface Outcome {
  id: string;
  rating: 'good' | 'warn' | 'bad';
  title: string;
  text: string;
  /** Design control that puts it right. */
  fix?: [control: SliderKey, label: string];
}

/** What happened, most serious first. A normal flight gives one good result. */
export function outcomes({ flight, motor, messages }: Assessment): Outcome[] {
  const list: Outcome[] = [];
  const has = (p: FlightResult['problems'][number]) => flight.problems.includes(p);
  const metres = (m: number) => `${Math.round(m).toLocaleString('en')} m`;
  if (has('motor-burst')) {
    return [{
      id: 'motor-burst', rating: 'bad', title: 'The motor casing burst at ignition',
      text: `Pressure passed the ${(motor.peakPressure * motor.casingSafetyFactor / 1e6).toFixed(0)} MPa the casing can hold, so KSLV never left the pad. The static test shows this safely.`,
      fix: ['throat', 'Widen the nozzle throat'],
    }];
  }
  if (has('no-liftoff')) {
    return [{
      id: 'no-liftoff', rating: 'bad', title: 'KSLV did not lift off', text: 'Thrust was less than its weight.',
      fix: ['grain', 'Lengthen the grain'],
    }];
  }
  if (has('unstable')) {
    list.push({
      id: 'unstable', rating: 'bad', title: 'KSLV tumbled after leaving the rail',
      text: `Its centre of pressure was ahead of its centre of gravity, so it turned over and only reached ${metres(flight.apogee)}.`,
      fix: ['span', 'Make the fins larger'],
    });
  }
  if (has('low-rail-speed')) {
    list.push({
      id: 'low-rail-speed', rating: 'bad', title: 'It left the rail too slowly',
      text: `At ${flight.railExitSpeed.toFixed(0)} m/s, the fins had too little airflow to steer. At least 15 m/s is needed.`,
      fix: ['grain', 'Lengthen the grain'],
    });
  }
  if (has('hard-landing')) {
    list.push({
      id: 'hard-landing', rating: 'bad', title: 'It landed too hard',
      text: `KSLV hit the ground at ${flight.landingSpeed.toFixed(1)} m/s, above the 9 m/s limit, and would be damaged.`,
      fix: ['parachute', 'Use a larger main parachute'],
    });
  }
  if (has('low-stability')) {
    list.push({
      id: 'low-stability', rating: 'warn', title: 'It wobbled on the way up',
      text: `The stability margin was only ${flight.padStability.toFixed(2)} body widths. A gust could have turned it over.`,
      fix: ['span', 'Make the fins larger'],
    });
  }
  const target = messages.find((m) => m.id === 'apogee');
  if (target) list.push({ id: 'target', rating: 'warn', title: target.title, text: target.text, fix: ['grain', 'Change the grain'] });
  const mach = messages.find((m) => m.id === 'mach');
  if (mach) list.push({ id: 'mach', rating: 'warn', title: mach.title, text: mach.text });
  if (!list.length) {
    list.push({
      id: 'normal', rating: 'good', title: 'A good flight',
      text: `KSLV reached ${metres(flight.apogee)}, released the Picosat, and landed gently at ${flight.landingSpeed.toFixed(1)} m/s.`,
    });
  }
  return list;
}
