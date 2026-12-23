import * as THREE from 'three';
import { CASING, type VehicleConfig } from '../config/vehicle';
import { turned, type Point } from './turned';

/**
 * A conical convergent-divergent nozzle, metres and degrees. The half angles
 * follow Richard Nakka's Kappa motor: https://www.nakka-rocketry.net/kappa.html
 */
export const NOZZLE = {
  /** Inlet half angles: steep at the wall, then shallow down to the throat. */
  inletSteep: 45,
  inletShallow: 25,
  /** Exit cone half angle. */
  exitCone: 12,
  /** Throat rounding before and after the narrowest point, in throat radii. */
  roundIn: 1.5,
  roundOut: 0.5,
  /** Wall at the exit. */
  wall: 0.004,
  /** The full-width part held in the casing, from the casing's aft end. */
  flange: { from: 0.05, to: 0.076 },
  ring: 0.008,
  screws: 12,
} as const;

/** Gap from the end of the casing to the first grain. */
export const CHAMBER_AFT = 0.084;
const rad = THREE.MathUtils.degToRad;

/** Inner radius of the aluminium casing and its wall, metres. */
export const casingOf = ({ grain }: VehicleConfig['motor']) => ({ inner: grain.outer / 2 + 0.001, wall: CASING.wall });

/** The gas side of the nozzle, from inlet to exit. Heights are from the casing's aft end. */
export function nozzleContour({ motor, nozzle }: Pick<VehicleConfig, 'motor' | 'nozzle'>) {
  const throat = nozzle.throat / 2;
  const exit = nozzle.exit / 2;
  const inlet = casingOf(motor).inner - 0.003;
  const bend = inlet * 0.62; // where the steep inlet turns shallow
  const steep = rad(NOZZLE.inletSteep), shallow = rad(NOZZLE.inletShallow), cone = rad(NOZZLE.exitCone);

  // Heights from the throat first.
  const arc = (radius: number, to: number, up: 1 | -1): Point[] => Array.from({ length: 9 }, (_, i) => {
    const a = (i / 8) * to;
    return [throat + radius * (1 - Math.cos(a)), up * radius * Math.sin(a)];
  });
  const before = arc(throat * NOZZLE.roundIn, shallow, 1).reverse();
  const after = arc(throat * NOZZLE.roundOut, cone, -1).slice(1);
  const [r1, y1] = before[0];
  const [r2, y2] = after[after.length - 1];
  const yBend = y1 + (bend - r1) / Math.tan(shallow);
  const yInlet = yBend + (inlet - bend) / Math.tan(steep);
  const yExit = y2 - (exit - r2) / Math.tan(cone);

  const throatAt = NOZZLE.flange.to - yInlet;
  const shift = ([r, y]: Point): Point => [r, y + throatAt];
  return {
    inlet: [[inlet, yInlet], [bend, yBend]].map((p) => shift(p as [number, number])),
    throat: [[bend, yBend] as const, ...before, ...after, [exit, yExit] as const].map(shift),
    throatAt,
    /** Height of the exit plane. Negative is outside the casing. */
    exitAt: yExit + throatAt,
  };
}

/** Graphite nozzle, its seals and the steel ring that holds it, with y = 0 at the casing's aft end. */
export function nozzleParts(config: Pick<VehicleConfig, 'motor' | 'nozzle'>, cut = false) {
  const { inlet, throat, throatAt, exitAt } = nozzleContour(config);
  const { inner } = casingOf(config.motor);
  const { from, to } = NOZZLE.flange;
  const exit = config.nozzle.exit / 2;
  const edge = exit + NOZZLE.wall;
  const lip = edge + 0.002;

  // Outside, the wall follows the gas side: 6 mm thick at the flange and 7 mm at the throat.
  const at = throat.reduce((r, [x, y]) => (y >= from ? Math.min(r, x) : r), Infinity);
  const neck = Math.max(at, config.nozzle.throat / 2) + 0.006;
  const grooves = [from + 0.007, from + 0.016];
  const depth = 0.0025, width = 0.004;
  const straight = (points: Point[]): Point[][] => points.slice(1).map((p, i) => [points[i], p]);

  const nozzle = turned([
    ...straight([
      [exit, exitAt], [lip, exitAt], [lip, exitAt + 0.005], [edge, exitAt + 0.007], [config.nozzle.throat / 2 + 0.007, throatAt], [neck, from], [inner, from],
      ...grooves.flatMap((y): Point[] => [[inner, y], [inner - depth, y], [inner - depth, y + width], [inner, y + width]]),
      [inner, to], inlet[0],
    ]),
    inlet, throat,
  ], cut);
  const seals = grooves.map((y) => turned(straight([
    [inner - depth, y], [inner, y], [inner, y + width], [inner - depth, y + width],
  ]), cut));
  const ring = turned(straight([
    [inner - 0.005, from - NOZZLE.ring], [inner, from - NOZZLE.ring], [inner, from], [inner - 0.005, from],
  ]), cut);
  return { nozzle, seals, ring };
}

/** Cap screws around the casing that hold the ring. `keep` can leave some out. */
export function nozzleScrews(config: Pick<VehicleConfig, 'motor'>, keep: (degrees: number) => boolean = () => true) {
  const { inner, wall } = casingOf(config.motor);
  const head = new THREE.CylinderGeometry(0.0032, 0.0032, 0.003, 14).rotateZ(Math.PI / 2)
    .translate(inner + wall + 0.0015, NOZZLE.flange.from - NOZZLE.ring / 2, 0);
  const heads = Array.from({ length: NOZZLE.screws }, (_, i) => ((i + 0.5) / NOZZLE.screws) * 360)
    .filter(keep).map((degrees) => head.clone().rotateY(-rad(degrees)));
  head.dispose();
  return heads;
}
