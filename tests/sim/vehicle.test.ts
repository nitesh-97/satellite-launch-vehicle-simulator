import { describe, expect, it } from 'vitest';
import { BASELINE } from '../../src/config/vehicle';
import {
  GRAVITY, atmosphere, centreOfPressure, descentSpeed, finMass, massProperties, parachuteDiameter,
  parachuteDragArea, rateStability, simulateFlight, simulateMotor, simulatePicosat, stabilityMargin,
} from '../../src/sim';
import { design, near } from './helpers';

const motor = simulateMotor(BASELINE);
const flight = simulateFlight(BASELINE);

describe('reference design: motor', () => {
  it.each([
    ['propellant mass', motor.propellantMass, 2.52],
    ['Kn at ignition', motor.samples[0].kn, 381],
    ['peak pressure', motor.peakPressure, 3.75e6],
    ['peak thrust', motor.peakThrust, 1765],
    ['average thrust', motor.averageThrust, 1687],
    ['burn time', motor.burnTime, 1.84],
    ['total impulse', motor.totalImpulse, 3100],
    ['specific impulse', motor.specificImpulse, 125],
    ['expansion ratio', motor.expansionRatio, 7.6],
    ['casing safety factor', motor.casingSafetyFactor, 2.7],
  ])('%s', (_, actual, expected) => near(actual, expected));
});

describe('reference design: mass and stability', () => {
  const dry = massProperties(BASELINE, 0);
  const loaded = massProperties(BASELINE, motor.propellantMass);
  it.each([
    ['mass without propellant', dry.mass, 14],
    ['CG without propellant', dry.cg, 1.17],
    ['liftoff mass', loaded.mass, 16.52],
    ['loaded CG', loaded.cg, 1.24],
    ['fin set mass', finMass(BASELINE), 1.1],
    ['loaded margin', flight.padStability, 1.62],
  ])('%s', (_, actual, expected) => near(actual, expected));
});

describe('reference design: flight', () => {
  it.each([
    ['liftoff acceleration', flight.liftoffAcceleration / GRAVITY, 9.9],
    ['rail exit speed', flight.railExitSpeed, 22.1],
    ['maximum speed', flight.maxSpeed, 178],
    ['maximum Mach', flight.maxMach, 0.52],
    ['apogee', flight.apogee, 1233],
    ['time to apogee', flight.events.apogee!, 15.7],
    ['landing speed', flight.landingSpeed, 6.5],
    ['flight time', flight.duration, 93],
  ])('%s', (_, actual, expected) => near(actual, expected));

  it.each([
    ['1 kg lighter', 1323, design((c) => { c.components.airframe.mass -= 1; })],
    ['1 kg heavier', 1147, design((c) => { c.components.airframe.mass += 1; })],
    ['drag coefficient 0.4', 1319, design((c) => { c.dragCoefficient = 0.4; })],
    ['drag coefficient 0.6', 1161, design((c) => { c.dragCoefficient = 0.6; })],
  ])('apogee when %s', (_, expected, config) => near(simulateFlight(config).apogee, expected));

  it('is a normal flight inside the model limits', () => {
    expect(flight.problems).toEqual([]);
    expect(flight.withinModelLimits).toBe(true);
  });
});

describe('reference design: recovery', () => {
  it.each([
    ['drogue', 14, 22, 0.63],
    ['main', 14, 6.5, 2.12],
    ['Picosat', 1, 5, 0.74],
  ])('%s diameter', (_, mass, speed, expected) => near(parachuteDiameter(mass, speed, 1.5), expected));

  it('lands the Picosat at 5 m/s', () => {
    const descent = simulatePicosat(BASELINE, flight.apogee);
    near(descent.landingSpeed, 5);
    expect(descent.samples.at(-1)!.altitude).toBe(0);
    expect(simulatePicosat(BASELINE, 0).duration).toBe(0);
  });
});

// Checks that do not rely on the reference numbers.
describe('independent physics', () => {
  it('turns every kilogram of propellant into Cf·c* of impulse', () => {
    near(motor.totalImpulse, motor.propellantMass * 1.5 * 818, 0.002);
    near(motor.measuredCStar, 818, 0.002);
    expect(motor.samples.at(-1)!.propellant).toBeCloseTo(0, 6);
  });

  it('balances gas made by the grain against gas leaving the nozzle', () => {
    const { pressure, kn } = motor.samples[0];
    const made = kn * BASELINE.motor.propellant.density * 5.13e-3 * (pressure / 1e6) ** 0.222;
    near(made, pressure / 818, 1e-6);
  });

  it('matches the closed-form vacuum flight', () => {
    // Without drag: v = Isp·g·ln(m0/m1) − g·t, then a ballistic coast.
    const vacuum = simulateFlight(design((c) => { c.dragCoefficient = 0; }));
    const m0 = massProperties(BASELINE, motor.propellantMass).mass;
    const m1 = massProperties(BASELINE, 0).mass;
    const burnout = 1.5 * 818 * Math.log(m0 / m1) - GRAVITY * motor.burnTime;
    near(vacuum.maxSpeed, burnout, 0.003);
    const at = vacuum.samples.find((s) => s.phase === 'coast')!;
    near(vacuum.apogee, at.altitude + at.speed ** 2 / (2 * GRAVITY), 0.002);
  });

  it('settles at terminal velocity under each parachute', () => {
    const { recovery } = BASELINE;
    const body = 0.5 * (Math.PI / 4) * 0.15 ** 2;
    const drogue = parachuteDragArea(recovery.drogueDiameter, 1.5) + body;
    const before = flight.samples.filter((s) => s.phase === 'drogue').at(-1)!;
    near(-before.speed, descentSpeed(before.mass, drogue, before.altitude), 0.005);
    near(flight.landingSpeed, descentSpeed(14, parachuteDragArea(recovery.mainDiameter, 1.5) + body), 0.005);
  });

  it('does not depend on the time step', () => {
    const fine = simulateFlight(BASELINE, simulateMotor(BASELINE, 0.0005), 0.0005);
    near(flight.apogee, fine.apogee, 0.003);
    near(flight.maxSpeed, fine.maxSpeed, 0.003);
    near(flight.duration, fine.duration, 0.003);
  });

  it('uses the standard atmosphere', () => {
    near(atmosphere(0).soundSpeed, 340.3, 0.001);
    near(atmosphere(1000).density, 1.112, 0.002);
    near(atmosphere(5000).density, 0.736, 0.003);
  });

  it('puts the fin centre of pressure behind the nose, and further back with bigger fins', () => {
    const cp = centreOfPressure(BASELINE);
    expect(cp).toBeGreaterThan(0.466 * BASELINE.noseLength);
    expect(cp).toBeLessThan(BASELINE.length);
    expect(centreOfPressure(design((c) => { c.fins.span = 0.24; }))).toBeGreaterThan(cp);
  });
});

describe('flight record', () => {
  it('runs through the phases in order, with time always advancing', () => {
    const phases = flight.samples.map((s) => s.phase).filter((p, i, all) => p !== all[i - 1]);
    expect(phases).toEqual(['powered', 'coast', 'drogue', 'main', 'landed']);
    flight.samples.forEach((s, i, all) => { if (i) expect(s.time).toBeGreaterThan(all[i - 1].time); });
    const { railExit, burnout, apogee, main, landing } = flight.events;
    const order = [railExit, burnout, apogee, main, landing] as number[];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('gives the same answer every time and leaves the design alone', () => {
    const before = structuredClone(BASELINE);
    expect(simulateFlight(BASELINE)).toEqual(flight);
    expect(BASELINE).toEqual(before);
  });
});

describe('poor designs', () => {
  const problems = (change: Parameters<typeof design>[0]) => simulateFlight(design(change)).problems;

  it('tumbles when the smallest fins cannot hold it straight', () => {
    const result = simulateFlight(design((c) => Object.assign(c.fins, { span: 0.1, root: 0.18, tip: 0.04, sweep: 0 })));
    expect(result.problems).toContain('unstable');
    expect(result.apogee).toBeLessThan(flight.apogee * 0.2);
    expect(result.events.landing).not.toBeNull();
  });
  it('warns about a low margin', () => {
    expect(problems((c) => { c.fins.span = 0.13; })).toEqual(['low-stability']);
  });
  it('bursts a motor with a tiny throat', () => {
    const result = simulateFlight(design((c) => { c.nozzle.throat = 0.012; }));
    expect(result.problems).toEqual(['motor-burst']);
    expect(result.apogee).toBe(0);
  });
  it('stays on the pad when too heavy', () => {
    expect(problems((c) => { c.components.payload.mass = 200; })).toEqual(['no-liftoff']);
  });
  it('leaves the rail slowly when overloaded', () => {
    expect(problems((c) => { c.components.payload.mass = 25; })).toContain('low-rail-speed');
  });
  it('lands hard under a small main parachute', () => {
    expect(problems((c) => { c.recovery.mainDiameter = 1.2; })).toEqual(['hard-landing']);
  });
  it('still lands when apogee is below the main parachute altitude', () => {
    const low = simulateFlight(design((c) => { c.motor.grain.count = 1; c.nozzle.throat = 0.0115; }));
    expect(low.apogee).toBeLessThan(200);
    expect(low.apogee).toBeGreaterThan(0);
    expect(low.events.main).not.toBeNull();
  });
  it('rejects a grain with no propellant', () => {
    expect(() => simulateMotor(design((c) => { c.motor.grain.core = 0.1; }))).toThrow(RangeError);
  });
  it('flags pressure outside the burn-rate data', () => {
    expect(simulateMotor(design((c) => { c.nozzle.throat = 0.04; })).withinBurnRateData).toBe(false);
  });
});

it('rates stability margins by body widths', () => {
  expect([-0.2, 0.9, 1.2, 1.6, 2.5, 2.8].map(rateStability)).toEqual(['unstable', 'low', 'fair', 'good', 'good', 'high']);
  expect(rateStability(stabilityMargin(BASELINE, motor.propellantMass))).toBe('good');
});
