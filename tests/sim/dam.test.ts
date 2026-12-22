import { describe, expect, it } from 'vitest';
import { HIRAKUD } from '../../src/config/dam';
import {
  damLoads, forecastLevels, levelAt, siltVolume, siltedBy, sonarDepth, storageAt, storageOverBed, surfaceAreaAt,
} from '../../src/sim';
import { near } from './helpers';

describe('Hirakud, published figures', () => {
  it('stores 8,136 million m³ when full and 2,318 at the lowest working level', () => {
    near(storageAt(HIRAKUD, 192.024), 8136e6, 1e-9);
    near(storageAt(HIRAKUD, 179.83), 2318e6, 0.001);
  });
  it('covers 743 km² when full and about 274 at the lowest working level', () => {
    near(surfaceAreaAt(HIRAKUD, 192.024), 743e6, 0.001);
    near(surfaceAreaAt(HIRAKUD, 179.83), 274e6, 0.02);
  });
  it('loses storage as the surveys found', () => {
    for (const [year, storage] of HIRAKUD.surveys) near(HIRAKUD.storage - siltedBy(HIRAKUD, year), storage, 1e-9);
    expect(siltedBy(HIRAKUD, 1957)).toBe(0);
    near(siltedBy(HIRAKUD, 1995.5), 8136e6 - (6210e6 + 5896e6) / 2, 1e-9);
  });
});

describe('loads on the assumed section', () => {
  // Worked by hand: 61 m high, 8 m crest, 50 m base.
  it('matches a hand calculation at the full level', () => {
    const loads = damLoads(HIRAKUD, 57.304, 9);
    near(loads.waterLoad, 0.5 * 9810 * 57.304 ** 2, 1e-9);
    near(loads.siltLoad, 121500, 1e-9);
    near(loads.weight, 24e3 * 60.96 * 29, 1e-9);
    near(loads.uplift, 0.5 * 9810 * 57.304 * 50 * 0.5, 1e-9);
    near(loads.sliding, (0.75 * (loads.weight - loads.uplift)) / (loads.waterLoad + loads.siltLoad), 1e-9);
    expect(loads.safe).toBe(true);
  });
  it('gets weaker as water and silt rise', () => {
    expect(damLoads(HIRAKUD, 60, 5).sliding).toBeLessThan(damLoads(HIRAKUD, 55, 5).sliding);
    expect(damLoads(HIRAKUD, 55, 9).overturning).toBeLessThan(damLoads(HIRAKUD, 55, 0).overturning);
  });
  it('copes with an empty reservoir', () => {
    expect(damLoads(HIRAKUD, 0, 0)).toMatchObject({ waterLoad: 0, siltLoad: 0, sliding: Infinity, safe: true });
  });
});

describe('forecast', () => {
  it('converts level to storage and back', () => {
    for (const level of [140, 160, 179.83, 192.024, 195]) expect(levelAt(HIRAKUD, storageAt(HIRAKUD, level))).toBeCloseTo(level, 9);
  });
  it('adds a day of net inflow each day', () => {
    const days = forecastLevels(HIRAKUD, 189, 20000, 16000, 14);
    expect(days[0].level).toBeCloseTo(189, 9);
    near(days[14].storage - days[0].storage, 4000 * 86400 * 14, 1e-9);
    expect(days.find((d) => d.status !== 'normal')!.day).toBe(6);
  });
  it('overtops when an inflow like the 2011 flood meets closed gates', () => {
    expect(forecastLevels(HIRAKUD, 189, 31000, 0, 14).at(-1)!.status).toBe('overtopped');
  });
  it('never drains below empty', () => {
    expect(forecastLevels(HIRAKUD, 180, 0, 42000, 14).at(-1)).toMatchObject({ storage: 0 });
  });
});

describe('survey', () => {
  it('turns echo time into depth', () => expect(sonarDepth(0.04)).toBeCloseTo(29.64, 6));

  it('measures silt and the water it displaces', () => {
    const original = [0, 0, 10, 10];
    const current = [4, 2, 10, 13];
    expect(siltVolume(original, current, 25)).toBe(225);
    // At 12 m, the last cell is dry and only 2 m of its silt was under water.
    expect(storageOverBed(original, 12, 25) - storageOverBed(current, 12, 25)).toBe((4 + 2 + 2) * 25);
    expect(() => siltVolume([0], [0, 1], 1)).toThrow(RangeError);
  });
});
