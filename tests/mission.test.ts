import { expect, it } from 'vitest';
import { HIRAKUD } from '../src/config/dam';
import { assess } from '../src/assess';
import { LAUNCH_SITE, downwind } from '../src/config/site';
import { DEFAULT_DESIGN, RANGES, toVehicle } from '../src/design';
import { MissionRun } from '../src/missionRun';
import { LAKE, heightAt } from '../src/scene/ground';
import { BREEZE, barometerHeight, driftAt, originalBedAt, canSatReach, pressureAt, siltAt, simulateCanSat } from '../src/sim';
import { sizeMotor } from '../src/sizing';

const run = () => new MissionRun(HIRAKUD, simulateCanSat(toVehicle(DEFAULT_DESIGN), 1233));

it('lands, drifts, then combines the surveys', () => {
  const mission = run();
  const seen = [mission.phase];
  mission.start();
  let last = Infinity;
  for (let i = 0; i < 4000 && mission.phase !== 'surveyed'; i++) {
    if (seen.at(-1) !== mission.phase) seen.push(mission.phase);
    expect(mission.altitude).toBeLessThanOrEqual(last);
    last = mission.altitude;
    mission.tick(1 / 60);
  }
  expect(mission.taken).toBe(61);
  mission.combine();
  mission.tick(2); expect(mission.combined).toBeGreaterThan(0.5);
  mission.tick(2);
  expect([...seen, mission.phase]).toEqual(['ready', 'descending', 'drifting', 'combined']);
});

it('floats at about 3% of the wind speed, over water', () => {
  const { readings } = run();
  let length = 0;
  readings.forEach((r, i) => {
    expect(originalBedAt(r.u, r.x)).toBeLessThan(HIRAKUD.surveyLevel - 5);
    if (i) length += Math.hypot(r.u - readings[i - 1].u, r.x - readings[i - 1].x);
  });
  expect(length / 600 / BREEZE).toBeCloseTo(0.03, 5);
});

it('lands where the launch stage says, on the same shore', () => {
  const { flight } = assess(DEFAULT_DESIGN);
  const descent = simulateCanSat(toVehicle(DEFAULT_DESIGN), flight.apogee), reach = canSatReach(flight, descent.duration);
  const mission = new MissionRun(HIRAKUD, descent, reach);
  mission.start();
  while (mission.phase === 'descending') mission.tick(1 / 60);
  const { u, x } = mission.position;
  expect(Math.hypot(u - LAUNCH_SITE.u, x - LAUNCH_SITE.x)).toBeCloseTo(reach, 0);
  // The rocket comes down on land, the CanSat past the shore. The map agrees with the pad's distance to the water.
  expect(driftAt(flight, flight.duration)).toBeLessThan(LAUNCH_SITE.shore);
  expect(reach).toBeGreaterThan(LAUNCH_SITE.shore);
  const pad = downwind(0), before = downwind(LAUNCH_SITE.shore - 20), after = downwind(LAUNCH_SITE.shore + 15);
  expect(originalBedAt(pad.u, pad.x)).toBeCloseTo(HIRAKUD.surveyLevel + LAUNCH_SITE.above, 0);
  const bed = ({ u, x }: { u: number; x: number }) => originalBedAt(u, x) + siltAt(HIRAKUD, 2000, u, x);
  expect(bed(before)).toBeGreaterThan(HIRAKUD.surveyLevel);
  expect(bed(after)).toBeLessThan(HIRAKUD.surveyLevel);
  expect(heightAt(0, LAUNCH_SITE.shore - 40)).toBeGreaterThan(LAKE);
  expect(heightAt(0, LAUNCH_SITE.shore + 40)).toBeLessThan(LAKE);
});

it('reaches the water from every target height, and says so when it does not', () => {
  for (const target of [RANGES.target.min, RANGES.target.max]) {
    const design = sizeMotor({ ...DEFAULT_DESIGN, target }), { flight } = assess(design);
    const descent = simulateCanSat(toVehicle(design), flight.apogee);
    expect(new MissionRun(HIRAKUD, descent, canSatReach(flight, descent.duration)).ashore, `${target} m`).toBe(false);
    expect(driftAt(flight, flight.duration)).toBeLessThan(LAUNCH_SITE.shore);
  }
  const short = new MissionRun(HIRAKUD, simulateCanSat(toVehicle(DEFAULT_DESIGN), 300));
  expect(short.ashore).toBe(true);
  short.start(); expect(short.phase).toBe('ready');
});

it('cannot start without a released CanSat, but still shows the combined surveys', () => {
  const mission = new MissionRun(HIRAKUD, null);
  mission.start(); expect(mission.phase).toBe('ready');
  mission.combine(); mission.tick(4); expect(mission.phase).toBe('combined');
});

it('succeeds when the averages agree with the official values, using real sensor errors', () => {
  const { check, readings } = run();
  expect(check.passed).toBe(true);
  expect(Math.abs(check.level.measured - HIRAKUD.surveyLevel)).toBeGreaterThan(0.05);
  expect(check.depth.measured).toBeCloseTo(readings.reduce((sum, r) => sum + r.depth, 0) / readings.length, 6);
});

it('works out height from air pressure', () => {
  expect(pressureAt(0)).toBeCloseTo(101325, 0);
  expect(pressureAt(1000)).toBeCloseTo(89875, -2); // standard atmosphere tables
  expect(barometerHeight(pressureAt(189), pressureAt(195.6))).toBeCloseTo(-6.6, 1);
});
