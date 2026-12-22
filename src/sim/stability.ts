import type { NoseShape, VehicleConfig } from '../config/vehicle';

export type StabilityRating = 'unstable' | 'low' | 'fair' | 'good' | 'high';

/** Nose centre of pressure as a fraction of its length (Barrowman). */
const NOSE_CP: Record<NoseShape, number> = { ogive: 0.466, cone: 2 / 3, ellipse: 1 / 3 };

export function finMass({ fins }: Pick<VehicleConfig, 'fins'>) {
  return fins.count * ((fins.root + fins.tip) / 2) * fins.span * fins.thickness * fins.density;
}

/** Mass (kg) and centre of gravity (metres from the nose tip). */
export function massProperties(config: VehicleConfig, propellant: number) {
  const { grain, aft } = config.motor;
  const parts = [
    ...Object.values(config.components),
    { mass: finMass(config), cg: config.fins.cg },
    { mass: propellant, cg: aft - (grain.count * grain.length) / 2 },
  ];
  const mass = parts.reduce((sum, p) => sum + p.mass, 0);
  return { mass, cg: parts.reduce((sum, p) => sum + p.mass * p.cg, 0) / mass };
}

/**
 * Barrowman centre of pressure, metres from the nose tip. Subsonic flow, small
 * angles, 3 or 4 fins. A cylindrical body adds no normal force.
 */
export function centreOfPressure({ diameter, length, noseLength, noseShape, fins }: VehicleConfig) {
  const { count, root, tip, span, sweep } = fins;
  const radius = diameter / 2;
  const noseForce = 2;
  const noseCp = NOSE_CP[noseShape] * noseLength;

  const midChord = Math.hypot(span, sweep + tip / 2 - root / 2);
  const interference = 1 + radius / (span + radius);
  const finForce = (interference * 4 * count * (span / diameter) ** 2)
    / (1 + Math.sqrt(1 + ((2 * midChord) / (root + tip)) ** 2));
  const finCp = length - root
    + ((sweep / 3) * (root + 2 * tip)) / (root + tip)
    + (root + tip - (root * tip) / (root + tip)) / 6;

  return (noseForce * noseCp + finForce * finCp) / (noseForce + finForce);
}

/** Distance from CG back to CP, in body diameters. Positive is stable. */
export function stabilityMargin(config: VehicleConfig, propellant: number) {
  return (centreOfPressure(config) - massProperties(config, propellant).cg) / config.diameter;
}

export function rateStability(margin: number): StabilityRating {
  if (margin < 0) return 'unstable';
  if (margin < 1) return 'low';
  if (margin < 1.5) return 'fair';
  return margin <= 2.5 ? 'good' : 'high';
}
