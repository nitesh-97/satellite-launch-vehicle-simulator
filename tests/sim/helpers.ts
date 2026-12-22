import { expect } from 'vitest';
import { BASELINE, type VehicleConfig } from '../../src/config/vehicle';

/** Passes when `actual` is within a fraction of `expected`; 2% unless given. */
export function near(actual: number, expected: number, tolerance = 0.02) {
  expect(Math.abs(actual - expected), `${actual} should be near ${expected}`)
    .toBeLessThanOrEqual(Math.abs(expected) * tolerance);
}

/** The baseline with changes applied to a private copy. */
export function design(change: (config: VehicleConfig) => void): VehicleConfig {
  const config = structuredClone(BASELINE);
  change(config);
  return config;
}
