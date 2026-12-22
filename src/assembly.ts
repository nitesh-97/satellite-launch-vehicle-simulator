import type { VehicleConfig } from './config/vehicle';
import { finMass, type MotorResult } from './sim';

export type PartId = 'airframe' | 'motor' | 'fins' | 'recovery' | 'avionics' | 'payload' | 'nose';

export interface Part {
  id: PartId;
  name: string;
  purpose: string;
  mass: number;
  /** Centre of gravity, metres from the nose tip. */
  cg: number;
}

/** Order in which parts are fitted. The body tube starts on the stand. */
export const ORDER: PartId[] = ['motor', 'fins', 'recovery', 'avionics', 'payload', 'nose'];
/** Every part, then lifting the rocket onto its rail. */
export const STEPS = ORDER.length + 1;

const TEXT: Record<PartId, [name: string, purpose: string]> = {
  airframe: ['Body tube', 'Holds every part in line and carries the thrust. It starts on the stand.'],
  motor: ['Motor', 'Steel casing with three KNSB propellant grains, a bulkhead and a graphite nozzle. It gives all the thrust.'],
  fins: ['Fin set', 'Three fins move the centre of pressure behind the centre of gravity, so KSLV flies straight.'],
  recovery: ['Recovery bay', 'Two actuators release the drogue at apogee, then the main parachute at 200 m. The shock cord keeps the rocket together.'],
  avionics: ['Avionics and telemetry', 'The flight computer reads the accelerometer, gyroscope, barometer and GPS, and radios the data to the ground.'],
  payload: ['Picosat', 'The payload. It separates at apogee and surveys the reservoir with sonar.'],
  nose: ['Nose cone', 'Cuts drag and shields the Picosat on the way up.'],
};

/** Name, purpose, mass and balance of each part in this design. */
export function partsOf(config: VehicleConfig, motor: MotorResult): Record<PartId, Part> {
  const { components: c, fins } = config;
  const { grain, aft } = config.motor;
  const loads: Record<PartId, { mass: number; cg: number }[]> = {
    airframe: [c.airframe],
    motor: [c.casing, c.nozzle, { mass: motor.propellantMass, cg: aft - (grain.count * grain.length) / 2 }],
    fins: [{ mass: finMass(config), cg: fins.cg }],
    recovery: [c.recovery],
    avionics: [c.avionics],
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

/** The body tube plus the first `fitted` parts. */
export function fittedParts(parts: Record<PartId, Part>, fitted: number) {
  return [parts.airframe, ...ORDER.slice(0, fitted).map((id) => parts[id])];
}
