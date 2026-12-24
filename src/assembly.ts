import type { VehicleConfig } from './config/vehicle';
import { finMass, type MotorResult } from './sim';

export type PartId = 'airframe' | 'motor' | 'fins' | 'avionics' | 'main' | 'drogue' | 'payload' | 'nose';
/** Everything done in this stage: fitting a part, the parachute release test, and lifting onto the rail. */
export type Step = PartId | 'release' | 'rail';

export interface Part {
  id: PartId;
  name: string;
  purpose: string;
  mass: number;
  /** Centre of gravity, metres from the nose tip. */
  cg: number;
}

/**
 * Order of work. The body tube starts on the stand. The parachute release is tested before
 * there is any propellant in the rocket, and the loaded motor goes in last.
 */
export const SEQUENCE: Step[] = ['fins', 'avionics', 'main', 'drogue', 'payload', 'nose', 'release', 'motor', 'rail'];
export const STEPS = SEQUENCE.length;
export const isPart = (step: Step): step is PartId => step !== 'release' && step !== 'rail';
/** The parts alone, in the order they are fitted. */
export const ORDER: PartId[] = SEQUENCE.filter(isPart);

const TEXT: Record<PartId, [name: string, purpose: string]> = {
  airframe: ['Body tube', 'Holds every part in line and carries the thrust. It opens at the middle band to let out the main parachute.'],
  motor: ['Motor', 'Aluminium casing with three KNSB propellant grains, a bulkhead and a graphite nozzle. It goes in last, and its igniter waits until KSLV is on the pad.'],
  fins: ['Fin set', 'Three fins move the centre of pressure behind the centre of gravity, so KSLV flies straight.'],
  main: ['Main parachute', 'Packed behind the avionics. At 200 m, the body opens at its middle band and lets it out. A shock cord keeps the two halves together.'],
  drogue: ['Drogue parachute', 'Packed under the nose cone. It comes out at apogee for a quick, steady fall. The main parachute alone would drift KSLV into the reservoir.'],
  avionics: ['Avionics and telemetry', 'Sits between the two parachutes and releases both. The flight computer reads the accelerometer, gyroscope, barometer and GPS, and radios the data to the ground.'],
  payload: ['CanSat', 'The payload: sensors, radio and sonar in a can. It separates at apogee.'],
  nose: ['Nose cone', 'Cuts drag and shields the CanSat on the way up.'],
};

/** Name, purpose, mass and balance of each part in this design. */
export function partsOf(config: VehicleConfig, motor: MotorResult): Record<PartId, Part> {
  const { components: c, fins } = config;
  const { grain, aft } = config.motor;
  const loads: Record<PartId, { mass: number; cg: number }[]> = {
    airframe: [c.airframe],
    motor: [c.casing, c.nozzle, { mass: motor.propellantMass, cg: aft - (grain.count * grain.length) / 2 }],
    fins: [{ mass: finMass(config), cg: fins.cg }],
    avionics: [c.avionics],
    main: [c.main],
    drogue: [c.drogue],
    payload: [c.payload],
    nose: [c.nose],
  };
  return Object.fromEntries(Object.entries(loads).map(([id, items]) => {
    const [name, purpose] = TEXT[id as PartId];
    return [id, { id, name, purpose, ...balance(items) }];
  })) as Record<PartId, Part>;
}

/** Combined mass, and centre of gravity measured from the nose tip. */
export function balance(items: { mass: number; cg: number }[]) {
  const mass = items.reduce((sum, i) => sum + i.mass, 0);
  return { mass, cg: items.reduce((sum, i) => sum + i.mass * i.cg, 0) / mass };
}

/** The body tube plus the parts from the first `fitted` steps. */
export function fittedParts(parts: Record<PartId, Part>, fitted: number) {
  return [parts.airframe, ...SEQUENCE.slice(0, fitted).filter(isPart).map((id) => parts[id])];
}
