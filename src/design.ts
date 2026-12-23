import { BASELINE, nozzleFor, type NoseShape, type VehicleConfig } from './config/vehicle';

/** Everything a visitor can change. SI units. */
export interface Design {
  payload: number;
  /** Target apogee, metres. */
  target: number;
  nose: NoseShape;
  span: number;
  root: number;
  tip: number;
  sweep: number;
  throat: number;
  core: number;
  grain: number;
  parachute: number;
}

export type SliderKey = Exclude<keyof Design, 'nose'>;

export const NOSE_SHAPES: NoseShape[] = ['ogive', 'cone', 'ellipse'];

/** Slider limits in SI units. `step` applies to the slider only; sized values can fall between steps. */
export const RANGES: Record<SliderKey, { min: number; max: number; step: number }> = {
  payload: { min: 0.1, max: 1, step: 0.05 },
  target: { min: 700, max: 2000, step: 50 },
  span: { min: 0.1, max: 0.26, step: 0.005 },
  root: { min: 0.18, max: 0.4, step: 0.005 },
  tip: { min: 0.04, max: 0.18, step: 0.005 },
  sweep: { min: 0, max: 0.2, step: 0.005 },
  throat: { min: 0.012, max: 0.03, step: 0.0005 },
  core: { min: 0.05, max: 0.092, step: 0.001 },
  grain: { min: 0.08, max: 0.18, step: 0.005 },
  parachute: { min: 0.8, max: 3, step: 0.05 },
};

export const DEFAULT_DESIGN: Design = {
  payload: BASELINE.components.payload.mass,
  target: 1200,
  nose: BASELINE.noseShape,
  span: BASELINE.fins.span,
  root: BASELINE.fins.root,
  tip: BASELINE.fins.tip,
  sweep: BASELINE.fins.sweep,
  throat: BASELINE.nozzle.throat,
  core: BASELINE.motor.grain.core,
  grain: BASELINE.motor.grain.length,
  parachute: BASELINE.recovery.mainDiameter,
};

export function toVehicle(d: Design): VehicleConfig {
  const c = structuredClone(BASELINE);
  c.components.payload.mass = d.payload;
  c.noseShape = d.nose;
  Object.assign(c.fins, { span: d.span, root: d.root, tip: d.tip, sweep: d.sweep });
  c.nozzle = nozzleFor(d.throat);
  Object.assign(c.motor.grain, { core: d.core, length: d.grain });
  c.recovery.mainDiameter = d.parachute;
  // The CanSat's own parachute is cut to land any mass at the same speed.
  c.recovery.payloadDiameter *= Math.sqrt(d.payload / BASELINE.components.payload.mass);
  return c;
}

// Shared links: a version, the nose, then each slider as a whole number.
const VERSION = '1';
const FIELDS: [SliderKey, number][] = [
  ['payload', 1000], ['target', 1], ['span', 1e4], ['root', 1e4], ['tip', 1e4], ['sweep', 1e4],
  ['throat', 1e4], ['core', 1e4], ['grain', 1e4], ['parachute', 1000],
];

export function encodeDesign(d: Design): string {
  return [VERSION, NOSE_SHAPES.indexOf(d.nose), ...FIELDS.map(([key, scale]) => Math.round(d[key] * scale))].join('-');
}

/** Reads a shared link. Anything malformed gives null; values outside the sliders are clamped. */
export function decodeDesign(text: string | null): Design | null {
  if (!text || !/^\d+(-\d+)+$/.test(text)) return null;
  const [version, nose, ...values] = text.split('-').map(Number);
  if (String(version) !== VERSION || !NOSE_SHAPES[nose] || values.length !== FIELDS.length) return null;
  const design = { ...DEFAULT_DESIGN, nose: NOSE_SHAPES[nose] };
  FIELDS.forEach(([key, scale], i) => {
    const { min, max } = RANGES[key];
    design[key] = Math.min(max, Math.max(min, values[i] / scale));
  });
  return design;
}
