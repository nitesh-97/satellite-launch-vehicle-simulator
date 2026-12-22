import type { VehicleConfig } from '../config/vehicle';
import { GRAVITY } from './atmosphere';
import type { MotorResult } from './motor';

export interface TestReading {
  /** Seconds from ignition. Negative before it. */
  time: number;
  /** Load cell, N. */
  thrust: number;
  /** Chamber pressure sensor, Pa. */
  pressure: number;
  /** What the motor simulation gives at this moment. */
  expectedThrust: number;
  expectedPressure: number;
}

export interface TestValues {
  impulse: number;
  averageThrust: number;
  peakPressure: number;
  burnTime: number;
  specificImpulse: number;
  cStar: number;
}

export type TestCheck = 'casing' | 'impulse';

export interface StaticTest {
  readings: TestReading[];
  /** Null when the casing failed, because the test stopped early. */
  measured: TestValues | null;
  predicted: TestValues;
  /** Burst pressure divided by the highest pressure measured. */
  casingSafetyFactor: number;
  /** Measured impulse divided by predicted, minus 1. Null when the casing failed. */
  impulseError: number | null;
  /** When the casing failed, seconds. Null if it held. */
  burstAt: number | null;
  failures: TestCheck[];
  passed: boolean;
}

export const TEST_LIMITS = { casingSafetyFactor: 2, impulseError: 0.05 };
/** Recording window around the burn, seconds. */
export const TEST_WINDOW = { before: 0.3, after: 0.5 };
const RATE = 100; // readings per second

/** Repeatable random numbers with a bell-shaped spread around 0. */
function createNoise(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < 4; i++) next();
  return () => (next() + next() + next() + next() - 2) * Math.sqrt(3);
}

/**
 * Fires the motor on a test stand and records it the way sensors would: 100
 * readings a second, about 1% noise, and a small load cell calibration error.
 * The same seed always gives the same recording.
 */
export function simulateStaticTest(
  { motor: design, nozzle }: Pick<VehicleConfig, 'motor' | 'nozzle'>, motor: MotorResult, seed = 1,
): StaticTest {
  const noise = createNoise(seed);
  const gain = 1 + Math.max(-2, Math.min(2, noise())) * 0.006;
  const { samples, burnTime } = motor;
  const burstAt = samples.find((s) => s.pressure >= design.burstPressure)?.time ?? null;
  const stop = burstAt ?? burnTime;

  let i = 0;
  const at = (time: number, key: 'thrust' | 'pressure') => {
    if (time < 0 || time > burnTime) return 0;
    while (i < samples.length - 2 && samples[i + 1].time <= time) i++;
    while (samples[i].time > time) i--;
    const from = samples[i], to = samples[i + 1];
    return from[key] + ((to[key] - from[key]) * (time - from.time)) / (to.time - from.time);
  };
  const { peakThrust, peakPressure } = motor;
  const readings: TestReading[] = [];
  const first = Math.round(-TEST_WINDOW.before * RATE);
  const last = Math.ceil((stop + TEST_WINDOW.after) * RATE);
  for (let n = first; n <= last; n++) {
    const time = n / RATE;
    const expectedThrust = at(time, 'thrust'), expectedPressure = at(time, 'pressure');
    const on = time <= stop ? 1 : 0;
    readings.push({
      time, expectedThrust, expectedPressure,
      thrust: on * expectedThrust * gain * (1 + noise() * 0.008) + noise() * peakThrust * 0.003,
      pressure: on * Math.min(expectedPressure, design.burstPressure) * (1 + noise() * 0.006) + noise() * peakPressure * 0.002,
    });
  }

  const predicted: TestValues = {
    impulse: motor.totalImpulse, averageThrust: motor.averageThrust, peakPressure, burnTime,
    specificImpulse: motor.specificImpulse, cStar: motor.measuredCStar,
  };
  if (burstAt !== null) {
    return {
      readings, measured: null, predicted, casingSafetyFactor: motor.casingSafetyFactor,
      impulseError: null, burstAt, failures: ['casing'], passed: false,
    };
  }

  // Average neighbours, so one noisy reading does not set the peak.
  let measuredPeak = 0;
  for (let k = 2; k < readings.length - 2; k++) {
    let sum = 0;
    for (let j = k - 2; j <= k + 2; j++) sum += readings[j].pressure;
    measuredPeak = Math.max(measuredPeak, sum / 5);
  }
  const burning = readings.filter((r) => r.pressure > measuredPeak * 0.1);
  const total = (key: 'thrust' | 'pressure') => burning.reduce((sum, r) => sum + r[key], 0) / RATE;
  const impulse = total('thrust');
  const measuredBurn = burning.length / RATE;
  const throatArea = (Math.PI / 4) * nozzle.throat ** 2;
  const measured: TestValues = {
    impulse, burnTime: measuredBurn, averageThrust: impulse / measuredBurn, peakPressure: measuredPeak,
    specificImpulse: impulse / (motor.propellantMass * GRAVITY),
    cStar: (throatArea * total('pressure')) / motor.propellantMass,
  };
  const casingSafetyFactor = design.burstPressure / measuredPeak;
  const impulseError = impulse / motor.totalImpulse - 1;
  const failures: TestCheck[] = [];
  if (casingSafetyFactor < TEST_LIMITS.casingSafetyFactor) failures.push('casing');
  if (Math.abs(impulseError) > TEST_LIMITS.impulseError) failures.push('impulse');
  return {
    readings, measured, predicted, casingSafetyFactor, impulseError, burstAt: null,
    failures, passed: failures.length === 0,
  };
}
