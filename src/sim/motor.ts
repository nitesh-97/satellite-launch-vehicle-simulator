import type { VehicleConfig } from '../config/vehicle';
import { GRAVITY } from './atmosphere';

export interface MotorSample {
  time: number;
  /** Chamber pressure, Pa. */
  pressure: number;
  /** N */
  thrust: number;
  /** Burning area divided by throat area. */
  kn: number;
  /** Propellant left, kg. */
  propellant: number;
}

export interface MotorResult {
  samples: MotorSample[];
  propellantMass: number;
  burnTime: number;
  totalImpulse: number;
  peakThrust: number;
  averageThrust: number;
  peakPressure: number;
  /** s */
  specificImpulse: number;
  /** c* recovered from the pressure trace, as in a static test, m/s. */
  measuredCStar: number;
  /** Nozzle exit area divided by throat area. */
  expansionRatio: number;
  /** Burst pressure divided by peak pressure. */
  casingSafetyFactor: number;
  /** False when pressure leaves the range covered by the burn-rate data. */
  withinBurnRateData: boolean;
}

/**
 * Steady-state burn of a stack of hollow cylindrical grains. Ignition rise and
 * tail-off are ignored: pressure starts at its first steady value and drops to
 * zero at burnout.
 */
export function simulateMotor({ motor, nozzle }: Pick<VehicleConfig, 'motor' | 'nozzle'>, dt = 0.002): MotorResult {
  const { propellant, grain, burstPressure } = motor;
  const { a, n, minPressure, maxPressure } = propellant.burnRate;
  if (!(grain.core > 0 && grain.core < grain.outer && grain.length > 0 && grain.count > 0)) {
    throw new RangeError('The grain needs a core smaller than its outer diameter, and a positive length.');
  }
  if (!(nozzle.throat > 0)) throw new RangeError('The nozzle throat must be larger than zero.');

  const throatArea = circle(nozzle.throat);
  const web = Math.min((grain.outer - grain.core) / 2, grain.length / 2);
  // P = (Kn·ρ·a·c*)^(1/(1−n)). `a` is in mm/s per MPaⁿ, hence the 1e-3 and 1e6.
  const pressureAt = (kn: number) =>
    1e6 * ((kn * propellant.density * a * 1e-3 * propellant.cStar) / 1e6) ** (1 / (1 - n));
  const rateAt = (pressure: number) => a * 1e-3 * (pressure / 1e6) ** n;

  const at = (time: number, burnt: number): MotorSample => {
    const core = grain.core + 2 * burnt;
    const length = grain.length - 2 * burnt;
    const faces = circle(grain.outer) - circle(core);
    const kn = (grain.count * (Math.PI * core * length + 2 * faces)) / throatArea;
    const pressure = pressureAt(kn);
    return {
      time, pressure, kn,
      thrust: nozzle.thrustCoefficient * throatArea * pressure,
      propellant: Math.max(0, grain.count * faces * length * propellant.density),
    };
  };

  const samples = [at(0, 0)];
  for (let burnt = 0; burnt < web;) {
    const last = samples[samples.length - 1];
    const rate = rateAt(last.pressure);
    const step = Math.min(dt, (web - burnt) / rate); // finish exactly at burnout
    burnt = step < dt ? web : burnt + rate * dt;
    samples.push(at(last.time + step, burnt));
  }

  const integrate = (key: 'thrust' | 'pressure') => {
    let sum = 0;
    for (let i = 1; i < samples.length; i++) {
      sum += ((samples[i][key] + samples[i - 1][key]) / 2) * (samples[i].time - samples[i - 1].time);
    }
    return sum;
  };
  const peak = (key: 'thrust' | 'pressure') => samples.reduce((m, s) => Math.max(m, s[key]), 0);

  const propellantMass = samples[0].propellant;
  const burnTime = samples[samples.length - 1].time;
  const totalImpulse = integrate('thrust');
  const peakPressure = peak('pressure');
  const lowPressure = samples.reduce((m, s) => Math.min(m, s.pressure), Infinity);
  return {
    samples, propellantMass, burnTime, totalImpulse, peakPressure,
    peakThrust: peak('thrust'),
    averageThrust: totalImpulse / burnTime,
    specificImpulse: totalImpulse / (propellantMass * GRAVITY),
    measuredCStar: (throatArea * integrate('pressure')) / propellantMass,
    expansionRatio: (nozzle.exit / nozzle.throat) ** 2,
    casingSafetyFactor: burstPressure / peakPressure,
    withinBurnRateData: lowPressure >= minPressure && peakPressure <= maxPressure,
  };
}

/** Thrust and remaining propellant at any time. Expects `time` to advance between calls. */
export function createMotorReader(motor: MotorResult) {
  const { samples, burnTime } = motor;
  let i = 0;
  return (time: number) => {
    if (time >= burnTime) return { thrust: 0, propellant: 0 };
    while (samples[i + 1].time <= time) i++;
    const from = samples[i], to = samples[i + 1];
    const k = (time - from.time) / (to.time - from.time);
    return {
      thrust: from.thrust + (to.thrust - from.thrust) * k,
      propellant: from.propellant + (to.propellant - from.propellant) * k,
    };
  };
}

const circle = (diameter: number) => (Math.PI / 4) * diameter ** 2;
