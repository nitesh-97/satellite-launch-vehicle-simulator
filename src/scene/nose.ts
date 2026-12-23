import type { NoseShape } from '../config/vehicle';
import { turned, type Point } from './turned';

const WALL = 0.003;
const TIP = 0.006; // rounded tip radius of the ogive

/** Radius of a tangent ogive with a rounded tip, at a height above its base. `length` includes the tip. */
export function ogiveRadius(r: number, length: number) {
  // Rounding shortens the nose, so start from a slightly longer ogive.
  let full = length, rho = 0, centre = 0;
  for (let i = 0; i < 12; i++) {
    rho = (r * r + full * full) / (2 * r);
    centre = Math.sqrt((rho - TIP) ** 2 - (rho - r) ** 2);
    full += length - (centre + TIP);
  }
  const meets = centre * (rho / (rho - TIP)); // where the round tip touches the ogive
  return (y: number) => (y <= meets
    ? Math.sqrt(rho * rho - y * y) + r - rho
    : Math.sqrt(Math.max(0, TIP * TIP - (y - centre) ** 2)));
}

/**
 * Hollow nose cone standing on y = 0, with a shoulder one body diameter long
 * below it that slides into the body tube.
 */
export function noseGeometry(shape: NoseShape, r: number, length: number, cut = false) {
  const radius = {
    ogive: ogiveRadius(r, length),
    cone: (y: number) => r * (1 - y / length),
    ellipse: (y: number) => r * Math.sqrt(Math.max(0, 1 - (y / length) ** 2)),
  }[shape];
  const steps = 72;
  const outside = Array.from({ length: steps + 1 }, (_, i): Point => {
    const y = i === steps ? length : length * Math.sin((i / steps) * (Math.PI / 2)); // closer together toward the tip
    return [i === steps ? 0 : radius(y), y];
  });
  // The inside is the same curve, smaller, which leaves a solid tip.
  const k = (r - WALL) / r;
  const inside = outside.map(([x, y]): Point => [x * k, y * k]).reverse();
  const fit = r - 0.0025, sleeve = fit - WALL, end = -2 * r;
  return turned([
    [[sleeve, end], [fit, end]],
    [[fit, end], [fit, 0]],
    [[fit, 0], [r, 0]],
    outside,
    inside,
    [[r * k, 0], [sleeve, 0]],
  ], cut);
}
