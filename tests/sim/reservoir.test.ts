import { describe, expect, it } from 'vitest';
import { HIRAKUD } from '../../src/config/dam';
import {
  GRID, crossSection, lakeAt, originalBedAt, reachAt, runSurvey, siltAt, siltedBy, siltedCurve, sonarDepth, storageAt, storageOverBed,
  surveyZones, surveyedSilt, surveyedVolume,
} from '../../src/sim';
import { near } from './helpers';

const area = GRID.cell ** 2;
const survey = runSurvey(HIRAKUD, 2000);
const centres: { i: number; u: number; x: number }[] = [];
for (let i = 0; i < GRID.rows * GRID.columns; i++) {
  const u = GRID.u + (Math.floor(i / GRID.columns) + 0.5) * GRID.cell, x = GRID.x + ((i % GRID.columns) + 0.5) * GRID.cell;
  if (lakeAt(u, x) > 0.999) centres.push({ i, u, x });
}

describe('bed', () => {
  it('holds what the storage curve says at every level', () => {
    const bed = centres.map(({ i }) => survey.original[i]);
    for (const level of [165, 179.83, 185, 192.024]) near(storageOverBed(bed, level, area), storageAt(HIRAKUD, level), 0.01);
  });
  it('covers the published area when full', () => {
    near(centres.filter(({ i }) => survey.original[i] < HIRAKUD.full).length * area, 743e6, 0.01);
  });
  it('is held in all around: every neighbour of the water is above the top of the dam or in the reservoir', () => {
    for (const { u, x } of centres) for (const [du, dx] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = u + du * GRID.cell, b = x + dx * GRID.cell;
      if (lakeAt(a, b) < 0.001) expect(originalBedAt(a, b)).toBeGreaterThanOrEqual(HIRAKUD.top);
    }
  });
});

describe('silt', () => {
  it('takes the published volume, split at the lowest working level', () => {
    const silted = centres.map(({ i, u, x }) => survey.original[i] + siltAt(HIRAKUD, 2000, u, x));
    near(storageOverBed(silted, HIRAKUD.full, area), 5896e6, 0.01);
    near(storageOverBed(silted, HIRAKUD.full, area) - storageOverBed(silted, HIRAKUD.low, area), 4823e6, 0.01);
  });
});

describe('survey', () => {
  it('turns every echo into its depth', () => {
    for (const p of survey.lines.flat()) {
      expect(p.depth).toBeCloseTo(sonarDepth(p.echo), 9);
      expect(p.depth + p.bed).toBeCloseTo(HIRAKUD.surveyLevel, 9);
    }
  });
  it.each([1979, 1991, 2000])('finds the published silt within 3%% in %i', (year) => {
    near(surveyedVolume(runSurvey(HIRAKUD, year)), siltedBy(HIRAKUD, year), 0.03);
  });
  it('finds almost no silt in the new reservoir', () => {
    expect(surveyedVolume(runSurvey(HIRAKUD, 1957))).toBeLessThan(0.002 * HIRAKUD.storage);
  });
});

describe('shared dataset', () => {
  it('gives zones that add up to the total volume', () => {
    const zones = surveyZones(survey);
    near(zones.reduce((sum, z) => sum + z.volume, 0), surveyedVolume(survey), 0.01);
    expect(zones.map((z) => z.removal)).toEqual(['high', 'medium', 'low', 'low']);
    expect(zones.every((z) => z.depthNow < z.depthBefore)).toBe(true);
  });
  it('takes the same silt off the storage curve', () => {
    const curve = siltedCurve(survey);
    near(curve.storage(HIRAKUD.full), 5896e6, 0.01);
    for (const level of [170, 185, 192]) expect(curve.level(curve.storage(level))).toBeCloseTo(level, 6);
  });
  it('shows the same bed in a cross-section', () => {
    const { left, right } = reachAt(10000);
    const points = crossSection(survey, 10000);
    expect([points[0].x, points.at(-1)!.x]).toEqual([left, right]);
    const wet = points.filter((p) => p.current < HIRAKUD.full);
    expect(wet.length).toBeGreaterThan(40);
    for (const p of wet) expect(p.current - p.original).toBeCloseTo(surveyedSilt(survey, 10000, p.x), 9);
  });
});
