import { BASELINE } from './config/vehicle';
import { DEFAULT_DESIGN, RANGES, toVehicle, type Design } from './design';
import { simulateFlight, simulateMotor } from './sim';

const PEAK_KN = 381; // the baseline's, so every sized motor runs at the same peak pressure
const STEP = 0.01; // coarse time step: sizing runs many flights

/** Throat diameter that gives a grain the baseline's peak pressure. */
function throatFor(core: number, length: number) {
  const { count, outer } = BASELINE.motor.grain;
  const web = Math.min((outer - core) / 2, length / 2);
  let area = 0;
  for (let i = 0; i <= 20; i++) {
    const x = (web * i) / 20, d = core + 2 * x;
    area = Math.max(area, count * (Math.PI * d * (length - 2 * x) + (Math.PI / 2) * (outer ** 2 - d ** 2)));
  }
  return Math.sqrt((4 * area) / (Math.PI * PEAK_KN));
}

/**
 * Grain sizes from least to most propellant, as one path from 0 to 1:
 * narrow the core to the baseline, then lengthen the grain, then narrow the core further.
 * Small motors keep their length, so thrust stays high enough for a brisk liftoff.
 */
function grainAt(s: number) {
  const mix = (a: number, b: number, k: number) => a + (b - a) * Math.min(1, Math.max(0, k));
  const length = mix(DEFAULT_DESIGN.grain, RANGES.grain.max, s * 3 - 1);
  const core = s < 1 / 3
    ? mix(RANGES.core.max, DEFAULT_DESIGN.core, s * 3)
    : mix(DEFAULT_DESIGN.core, RANGES.core.min, s * 3 - 2);
  return { core, length };
}

/** Changes the grain and throat so the design reaches its target apogee. */
export function sizeMotor(design: Design): Design {
  const tenth = (m: number) => Math.round(m * 1e4) / 1e4; // 0.1 mm
  const at = (s: number): Design => {
    const { core, length } = grainAt(s);
    const d = { ...design, core: tenth(core), grain: tenth(length) };
    return { ...d, throat: tenth(throatFor(d.core, d.grain)) };
  };
  let low = 0, high = 1;
  for (let i = 0; i < 12; i++) {
    const middle = (low + high) / 2;
    const vehicle = toVehicle(at(middle));
    if (simulateFlight(vehicle, simulateMotor(vehicle, STEP), STEP).apogee < design.target) low = middle;
    else high = middle;
  }
  return at((low + high) / 2);
}
