import { expect, it } from 'vitest';
import { HIRAKUD } from '../src/config/dam';
import { DEFAULT_DESIGN, toVehicle } from '../src/design';
import { MissionRun } from '../src/missionRun';
import { originalBedAt, simulatePicosat } from '../src/sim';

const run = () => new MissionRun(HIRAKUD, simulatePicosat(toVehicle(DEFAULT_DESIGN), 1233));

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

it('drifts over water at the speed of the breeze', () => {
  const { readings } = run();
  let length = 0;
  readings.forEach((r, i) => {
    expect(originalBedAt(r.u, r.x)).toBeLessThan(HIRAKUD.surveyLevel - 5);
    if (i) length += Math.hypot(r.u - readings[i - 1].u, r.x - readings[i - 1].x);
  });
  expect(length / 600).toBeCloseTo(0.5, 1);
});

it('cannot start without a released Picosat, but still shows the combined surveys', () => {
  const mission = new MissionRun(HIRAKUD, null);
  mission.start(); expect(mission.phase).toBe('ready');
  mission.combine(); mission.tick(4); expect(mission.phase).toBe('combined');
});
