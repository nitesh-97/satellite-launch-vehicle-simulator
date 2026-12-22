import { describe, expect, it } from 'vitest';
import { assess } from '../src/assess';
import { BASELINE } from '../src/config/vehicle';
import { DEFAULT_DESIGN, RANGES, toVehicle, type Design } from '../src/design';
import { simulateMotor, simulateStaticTest } from '../src/sim';
import { sizeMotor } from '../src/sizing';
import { SAFETY_CHECKS, TestRun } from '../src/testRun';

const fire = (design: Design, seed = 1) => {
  const vehicle = toVehicle(design);
  return simulateStaticTest(vehicle, simulateMotor(vehicle), seed);
};

describe('static test recording', () => {
  const motor = simulateMotor(BASELINE);
  const test = simulateStaticTest(BASELINE, motor);

  it('expects exactly what the motor simulation gives', () => {
    for (const r of test.readings) {
      if (r.time < 0 || r.time > motor.burnTime) { expect(r.expectedThrust).toBe(0); continue; }
      const nearest = motor.samples.reduce((a, b) => (Math.abs(b.time - r.time) < Math.abs(a.time - r.time) ? b : a));
      expect(r.expectedThrust / nearest.thrust).toBeCloseTo(1, 2);
      expect(r.expectedPressure / nearest.pressure).toBeCloseTo(1, 2);
    }
  });

  it('measures close to it, with visible noise', () => {
    const burning = test.readings.filter((r) => r.expectedThrust > 0);
    const rms = (key: 'thrust' | 'pressure', want: 'expectedThrust' | 'expectedPressure') =>
      Math.sqrt(burning.reduce((s, r) => s + (r[key] / r[want] - 1) ** 2, 0) / burning.length);
    for (const e of [rms('thrust', 'expectedThrust'), rms('pressure', 'expectedPressure')]) {
      expect(e).toBeGreaterThan(0.002);
      expect(e).toBeLessThan(0.025);
    }
  });

  it('passes the baseline whatever the noise', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { passed, measured, predicted, impulseError } = simulateStaticTest(BASELINE, motor, seed);
      expect(passed).toBe(true);
      expect(Math.abs(impulseError!)).toBeLessThan(0.03);
      for (const key of ['peakPressure', 'burnTime', 'specificImpulse', 'cStar', 'averageThrust'] as const) {
        expect(measured![key] / predicted[key], key).toBeGreaterThan(0.96);
        expect(measured![key] / predicted[key], key).toBeLessThan(1.04);
      }
    }
  });

  it('repeats for a seed and differs between seeds', () => {
    expect(fire(DEFAULT_DESIGN, 5)).toEqual(fire(DEFAULT_DESIGN, 5));
    expect(fire(DEFAULT_DESIGN, 5).readings).not.toEqual(fire(DEFAULT_DESIGN, 6).readings);
  });

  it('stops when the casing fails', () => {
    const test = fire({ ...DEFAULT_DESIGN, throat: 0.012 });
    expect(test).toMatchObject({ passed: false, measured: null, failures: ['casing'] });
    expect(test.burstAt).not.toBeNull();
    for (const r of test.readings) expect(r.pressure).toBeLessThan(BASELINE.motor.burstPressure * 1.04);
    const after = test.readings.filter((r) => r.time > test.burstAt!);
    for (const r of after) expect(r.pressure).toBeLessThan(BASELINE.motor.burstPressure * 0.05);
  });

  it('agrees with the design stage about the casing, at every slider limit', () => {
    for (const throat of [RANGES.throat.min, 0.016, 0.018, RANGES.throat.max]) for (const core of [RANGES.core.min, RANGES.core.max]) for (const grain of [RANGES.grain.min, RANGES.grain.max]) {
      const design = { ...DEFAULT_DESIGN, throat, core, grain };
      const { ratings, motor } = assess(design);
      const test = fire(design);
      for (const r of test.readings) expect(Number.isFinite(r.thrust + r.pressure + r.expectedThrust)).toBe(true);
      // Sensor noise can tip a motor that sits right on the limit.
      if (Math.abs(motor.casingSafetyFactor - 2) < 0.03) continue;
      expect(test.failures.includes('casing')).toBe(ratings.casing === 'bad');
      expect(test.failures).not.toContain('impulse');
    }
  });

  it('passes motors sized by the Capacity stage', () => {
    for (const target of [500, 2000]) expect(fire(sizeMotor({ ...DEFAULT_DESIGN, target })).passed).toBe(true);
  });
});

describe('firing sequence', () => {
  const run = () => new TestRun(fire(DEFAULT_DESIGN));
  const ready = () => { const r = run(); SAFETY_CHECKS.forEach((_, i) => r.check(i, true)); return r; };

  it('will not arm or start early', () => {
    const r = run();
    r.arm(); expect(r.phase).toBe('checks');
    r.start(); expect(r.phase).toBe('checks');
    r.check(0, true); r.arm(); expect(r.phase).toBe('checks');
  });
  it('counts down, fires and finishes', () => {
    const r = ready();
    r.arm(); r.start();
    r.tick(4.9); expect(r.phase).toBe('countdown');
    r.tick(0.2); expect(r.phase).toBe('firing');
    for (let i = 0; i < 400; i++) r.tick(0.01);
    expect(r.phase).toBe('done');
    expect(r.clock).toBe(r.end);
    r.replay(0.25); r.tick(1);
    expect(r.clock).toBeCloseTo(-0.05, 9);
  });
  it('holds safely, and needs the checks again', () => {
    const r = ready();
    r.arm(); r.start(); r.tick(3); r.hold();
    expect(r.phase).toBe('checks');
    expect(r.ready).toBe(false);
    r.tick(10); expect(r.phase).toBe('checks');
  });
});
