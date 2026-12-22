import type { VehicleConfig } from '../config/vehicle';
import { GRAVITY, atmosphere } from './atmosphere';
import { createMotorReader, simulateMotor, type MotorResult } from './motor';
import { parachuteDragArea } from './recovery';
import { massProperties, stabilityMargin } from './stability';

export type FlightPhase = 'powered' | 'coast' | 'drogue' | 'main' | 'landed';
export type FlightProblem = 'motor-burst' | 'no-liftoff' | 'unstable' | 'low-stability' | 'low-rail-speed' | 'hard-landing';

/** Limits behind the reported problems. */
export const LIMITS = {
  /** Minimum speed for the fins to steer, m/s. */
  railSpeed: 15,
  /** Top of Nakka's range for a main parachute, m/s. */
  landingSpeed: 9,
  /** Calibres. */
  stability: 1,
  /** Barrowman and a constant drag coefficient stop being reasonable beyond this. */
  mach: 0.8,
};

export interface FlightSample {
  time: number;
  /** Metres above the pad. */
  altitude: number;
  /** Upward speed, m/s. */
  speed: number;
  /** Upward acceleration, m/s². */
  acceleration: number;
  mass: number;
  thrust: number;
  phase: FlightPhase;
}

export interface FlightResult {
  samples: FlightSample[];
  /** Empty for a normal flight. */
  problems: FlightProblem[];
  liftoffAcceleration: number;
  railExitSpeed: number;
  /** Calibres, on the pad and when leaving the rail. */
  padStability: number;
  railExitStability: number;
  maxSpeed: number;
  maxMach: number;
  /** Highest acceleration under thrust, m/s². Excludes parachute opening. */
  maxAcceleration: number;
  maxDynamicPressure: number;
  apogee: number;
  /** Seconds from ignition. Null when it never happened. */
  events: Record<'railExit' | 'burnout' | 'apogee' | 'main' | 'landing', number | null>;
  landingSpeed: number;
  duration: number;
  withinModelLimits: boolean;
}

/**
 * Vertical flight from ignition to landing. Speed is updated before position.
 * Parachutes open instantly, and the full dry mass descends (slightly
 * conservative, since the Picosat leaves at apogee).
 *
 * A rocket with its CP ahead of its loaded CG tumbles once off the rail. That is
 * represented by average broadside drag and no useful thrust: a teaching
 * approximation, not a trajectory prediction.
 */
export function simulateFlight(config: VehicleConfig, motor: MotorResult = simulateMotor(config), dt = 0.002): FlightResult {
  const readMotor = createMotorReader(motor);
  const dryMass = massProperties(config, 0).mass;
  const bodyArea = config.dragCoefficient * (Math.PI / 4) * config.diameter ** 2;
  const tumbleArea = 1.2 * config.length * config.diameter * (2 / Math.PI);
  const { recovery } = config;
  const drogueArea = parachuteDragArea(recovery.drogueDiameter, recovery.dragCoefficient);
  const mainArea = parachuteDragArea(recovery.mainDiameter, recovery.dragCoefficient);

  const liftoffAcceleration = motor.samples[0].thrust / (dryMass + motor.propellantMass) - GRAVITY;
  const result: FlightResult = {
    samples: [], problems: [], liftoffAcceleration,
    railExitSpeed: 0,
    padStability: stabilityMargin(config, motor.propellantMass),
    railExitStability: stabilityMargin(config, motor.propellantMass),
    maxSpeed: 0, maxMach: 0, maxAcceleration: 0, maxDynamicPressure: 0,
    apogee: 0, landingSpeed: 0, duration: 0, withinModelLimits: true,
    events: { railExit: null, burnout: null, apogee: null, main: null, landing: null },
  };
  const { events, samples } = result;
  if (motor.casingSafetyFactor <= 1) result.problems.push('motor-burst');
  // Judged at ignition, like the capacity rule: this model has no hold-down.
  if (liftoffAcceleration <= 0) result.problems.push('no-liftoff');
  if (result.problems.length) {
    samples.push({
      time: 0, altitude: 0, speed: 0, acceleration: 0,
      mass: dryMass + motor.propellantMass, thrust: 0, phase: 'landed',
    });
    return result;
  }

  let time = 0, altitude = 0, speed = 0, tumbling = false;
  let phase: FlightPhase = 'powered';
  for (let i = 0; ; i++) {
    const burn = readMotor(time);
    const mass = dryMass + burn.propellant;
    const air = atmosphere(altitude);
    const dynamicPressure = 0.5 * air.density * speed ** 2;
    let area = tumbling ? tumbleArea : bodyArea;
    if (phase === 'drogue') area += drogueArea;
    if (phase === 'main') area += mainArea;
    const thrust = tumbling ? 0 : burn.thrust;
    const acceleration = (thrust - Math.sign(speed) * dynamicPressure * area) / mass - GRAVITY;

    const before: FlightPhase = phase;
    if (phase === 'powered' && time >= motor.burnTime) {
      phase = 'coast';
      events.burnout = time;
    }
    if (i % 10 === 0 || phase !== before) samples.push({ time, altitude, speed, acceleration, mass, thrust, phase });

    speed += acceleration * dt;
    altitude += speed * dt;
    time += dt;

    result.maxSpeed = Math.max(result.maxSpeed, speed);
    result.maxMach = Math.max(result.maxMach, Math.abs(speed) / air.soundSpeed);
    result.maxDynamicPressure = Math.max(result.maxDynamicPressure, dynamicPressure);
    if (thrust > 0) result.maxAcceleration = Math.max(result.maxAcceleration, acceleration);

    if (events.railExit === null && altitude >= config.railTravel) {
      events.railExit = time;
      result.railExitSpeed = speed;
      result.railExitStability = stabilityMargin(config, readMotor(time).propellant);
      tumbling = result.padStability < 0;
    }
    if (events.apogee === null && speed <= 0) {
      events.apogee = time;
      result.apogee = altitude;
      // Burnout may still lie ahead for a tumbling rocket; the motor no longer matters.
      events.burnout ??= motor.burnTime;
      phase = 'drogue';
    }
    if (phase === 'drogue' && altitude <= recovery.mainAltitude) {
      phase = 'main';
      events.main = time;
    }
    if (events.apogee !== null && altitude <= 0) {
      events.landing = result.duration = time;
      result.landingSpeed = -speed;
      samples.push({ time, altitude: 0, speed: 0, acceleration: 0, mass: dryMass, thrust: 0, phase: 'landed' });
      break;
    }
  }

  if (result.padStability < 0) result.problems.push('unstable');
  else if (result.padStability < LIMITS.stability) result.problems.push('low-stability');
  if (result.railExitSpeed < LIMITS.railSpeed) result.problems.push('low-rail-speed');
  if (result.landingSpeed > LIMITS.landingSpeed) result.problems.push('hard-landing');
  result.withinModelLimits = result.maxMach <= LIMITS.mach && motor.withinBurnRateData;
  return result;
}
