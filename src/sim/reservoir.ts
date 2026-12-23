import type { DamConfig } from '../config/dam';
import { BED, GRID, SILT, WAY } from '../config/hirakud.data';
import { WATER_SOUND_SPEED, siltVolume, siltedBy, sonarDepth, storageAt, storageOverBed, type StorageCurve } from './dam';

/**
 * Hirakud Reservoir and its simulated sonar survey.
 * `u` is metres upstream from the dam, `x` is metres across, to the right when looking upstream.
 * Beds are metres above sea level. The shoreline is real; the bed and the spread of the silt are estimates
 * that reproduce the published storage (see tools/hirakud.mjs).
 */
export { GRID };
const CELL_AREA = GRID.cell ** 2;
const CELLS = GRID.rows * GRID.columns;
/** Size of a sonar reading's random error, metres. */
const SONAR_ERROR = 0.12;

const unpack = (base64: string, map: (value: number) => number) => {
  const bytes = atob(base64);
  return Float64Array.from({ length: bytes.length / 2 }, (_, i) => map(bytes.charCodeAt(2 * i) + 256 * bytes.charCodeAt(2 * i + 1)));
};
/** Original bed, and the land around it. */
const ground = unpack(BED, (v) => 100 + v / 100);
const silt2000 = unpack(SILT, (v) => v / 100);
/** Kilometres to the dam by water. −1 outside the reservoir. */
const way = unpack(WAY, (v) => (v ? (v - 1) / 10 : -1));
const lake = way.map((v) => (v < 0 ? 0 : 1));

const cellU = (row: number) => GRID.u + (row + 0.5) * GRID.cell;
const cellX = (column: number) => GRID.x + (column + 0.5) * GRID.cell;

/** A grid's value between its cells. The outermost cells continue beyond the edge. */
function sample(grid: Float64Array, u: number, x: number) {
  const r = Math.min(GRID.rows - 1, Math.max(0, (u - GRID.u) / GRID.cell - 0.5));
  const c = Math.min(GRID.columns - 1, Math.max(0, (x - GRID.x) / GRID.cell - 0.5));
  const r0 = Math.min(GRID.rows - 2, Math.floor(r)), c0 = Math.min(GRID.columns - 2, Math.floor(c));
  const i = r0 * GRID.columns + c0, fr = r - r0, fc = c - c0;
  return (grid[i] * (1 - fc) + grid[i + 1] * fc) * (1 - fr) + (grid[i + GRID.columns] * (1 - fc) + grid[i + GRID.columns + 1] * fc) * fr;
}

/** Bed before any silt, or the land's height outside the reservoir. */
export const originalBedAt = (u: number, x: number) => sample(ground, u, x);
/** 1 inside the reservoir, 0 outside, and between the two along the shore. */
export const lakeAt = (u: number, x: number) => sample(lake, u, x);

/** How much of the silt found by 2000 had settled by a year. */
const share = (dam: DamConfig, year: number) => siltedBy(dam, year) / siltedBy(dam, 2000);

/** Silt thickness in a year. */
export const siltAt = (dam: DamConfig, year: number, u: number, x: number) => sample(silt2000, u, x) * share(dam, year);

/** Silt against the deepest part of the dam. */
export function siltAtDam(dam: DamConfig, year: number) {
  let most = 0;
  for (let i = 0; i < CELLS; i++) if (way[i] === 0) most = Math.max(most, silt2000[i]);
  return most * share(dam, year);
}

/** Small invented humps, so that a short sonar track has something to find. They even out over a cell. */
const humps = (u: number, x: number) => 0.55 * Math.sin(u / 31 + x / 57) + 0.4 * Math.sin(x / 19 - u / 43);

export interface Sounding {
  u: number;
  x: number;
  /** Round trip of the pulse, seconds. */
  echo: number;
  depth: number;
  /** Bed level from this reading. */
  bed: number;
}

/** Repeatable random number from -1 to 1. */
export function jitter(seed: number) {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
}

/** The bed in a year, with its small humps. */
export const bedAt = (dam: DamConfig, year: number, u: number, x: number) => originalBedAt(u, x) + siltAt(dam, year, u, x) + humps(u, x);

/** One simulated sonar reading at the survey's water level. */
export function sound(dam: DamConfig, year: number, u: number, x: number, seed: number): Sounding {
  const actual = dam.surveyLevel - bedAt(dam, year, u, x);
  const echo = Math.max(0, (2 * (actual + SONAR_ERROR * jitter(seed))) / WATER_SOUND_SPEED);
  const depth = sonarDepth(echo);
  return { u, x, echo, depth, bed: dam.surveyLevel - depth };
}

/** Survey lines over water at least 2 m deep in 2000: across every 2 km, and along every 5 km. A reading every 250 m. */
export function surveyLines(dam: DamConfig): { u: number; x: number }[][] {
  const lines: { u: number; x: number }[][] = [];
  const collect = (points: { u: number; x: number }[]) => {
    let line: { u: number; x: number }[] = [];
    for (const p of [...points, null]) {
      if (p && lakeAt(p.u, p.x) > 0.99 && originalBedAt(p.u, p.x) + siltAt(dam, 2000, p.u, p.x) < dam.surveyLevel - 2) line.push(p);
      else if (line.length) { lines.push(line); line = []; }
    }
  };
  const deep = GRID.rows * GRID.cell, wide = GRID.columns * GRID.cell;
  for (let u = 750; u < GRID.u + deep; u += 2000) collect(Array.from({ length: wide / 250 }, (_, i) => ({ u, x: GRID.x + i * 250 })));
  for (let x = GRID.x + 1750; x < GRID.x + wide; x += 5000) collect(Array.from({ length: deep / 250 }, (_, i) => ({ u: GRID.u + i * 250, x })));
  return lines;
}

/** One dataset behind the siltation, capacity and bathymetry views. */
export interface Survey {
  dam: DamConfig;
  year: number;
  lines: Sounding[][];
  /** Bed levels and silt thickness by cell, row by row from downstream. */
  original: Float64Array;
  current: Float64Array;
  silt: Float64Array;
}

const NEAREST = 8;
/** For each reservoir cell, the readings it is filled from and their weights. Depends on the lines only. */
function stencilOf(points: { u: number; x: number }[]) {
  const from = new Int32Array(CELLS * NEAREST).fill(-1);
  const weight = new Float64Array(from.length);
  const nearest = new Float64Array(NEAREST);
  for (let cell = 0; cell < CELLS; cell++) {
    if (!lake[cell]) continue;
    const u = cellU(Math.floor(cell / GRID.columns)), x = cellX(cell % GRID.columns);
    nearest.fill(Infinity);
    const at = cell * NEAREST;
    for (let i = 0; i < points.length; i++) {
      const d = (points[i].u - u) ** 2 + (points[i].x - x) ** 2;
      if (d >= nearest[NEAREST - 1]) continue;
      let k = NEAREST - 1;
      for (; k > 0 && nearest[k - 1] > d; k--) {
        nearest[k] = nearest[k - 1];
        from[at + k] = from[at + k - 1];
      }
      nearest[k] = d;
      from[at + k] = i;
    }
    let sum = 0;
    for (let k = 0; k < NEAREST; k++) sum += weight[at + k] = 1 / (nearest[k] + 100 ** 2);
    for (let k = 0; k < NEAREST; k++) weight[at + k] /= sum;
  }
  return { from, weight };
}
let cached: { lines: { u: number; x: number }[][]; stencil: ReturnType<typeof stencilOf> } | null = null;

/** Simulates every survey line and fills the grid between them, as silt over the known original bed. */
export function runSurvey(dam: DamConfig, year: number): Survey {
  if (!cached) {
    const lines = surveyLines(dam);
    cached = { lines, stencil: stencilOf(lines.flat()) };
  }
  const { from, weight } = cached.stencil;
  let seed = 1000;
  const lines = cached.lines.map((line) => line.map(({ u, x }) => sound(dam, year, u, x, seed++)));
  const measured = lines.flat().map((p) => p.bed - originalBedAt(p.u, p.x) - humps(p.u, p.x));
  const silt = new Float64Array(CELLS), current = ground.slice();
  for (let cell = 0; cell < CELLS; cell++) {
    if (!lake[cell]) continue;
    let thickness = 0;
    for (let k = cell * NEAREST; k < (cell + 1) * NEAREST; k++) thickness += measured[from[k]] * weight[k];
    // Shallow shores are beyond the survey boat: silt there thins out with the water.
    thickness *= Math.min(1, Math.max(0, dam.full - 0.6 - ground[cell]) / 6);
    silt[cell] = thickness > SONAR_ERROR ? thickness : 0; // thinner than the sonar can tell
    current[cell] += silt[cell];
  }
  return { dam, year, lines, original: ground, current, silt };
}

/** Surveyed silt thickness at any point, metres. */
export const surveyedSilt = ({ silt }: Survey, u: number, x: number) => sample(silt, u, x);

/** Silt measured in the whole reservoir, m³. */
export const surveyedVolume = (survey: Survey) => siltVolume(survey.original, survey.current, CELL_AREA);

/** Storage curve with the surveyed silt in place. */
export function siltedCurve({ dam, original, current }: Survey): StorageCurve {
  // Only the reservoir changes, so land outside it cancels out.
  const storage = (level: number) => Math.max(0, storageAt(dam, level)
    - (storageOverBed(original, level, CELL_AREA) - storageOverBed(current, level, CELL_AREA)));
  return {
    storage,
    level(wanted) {
      let low = dam.foundation, high = dam.top + 40;
      for (let i = 0; i < 40; i++) {
        const middle = (low + high) / 2;
        if (storage(middle) < wanted) low = middle; else high = middle;
      }
      return high;
    },
  };
}

/** Bed levels along a line parallel to the dam, from the reservoir's left edge to its right. Dry land is cut off just above the full level. */
export function crossSection(survey: Survey, u: number, points = 121) {
  const { left, right } = reachAt(u), { full } = survey.dam;
  return Array.from({ length: points }, (_, i) => {
    const x = left + ((right - left) * i) / (points - 1);
    const original = Math.min(full + 1, lakeAt(u, x) > 0.5 ? originalBedAt(u, x) : Infinity);
    return { x, original, current: Math.min(full + 1, original + surveyedSilt(survey, u, x)) };
  });
}

/** The reservoir's edges on a line parallel to the dam. */
export function reachAt(u: number) {
  const row = Math.min(GRID.rows - 1, Math.max(0, Math.floor((u - GRID.u) / GRID.cell)));
  const inside = Array.from({ length: GRID.columns }, (_, c) => c).filter((c) => lake[row * GRID.columns + c]);
  return { left: cellX((inside[0] ?? 0) - 1), right: cellX((inside.at(-1) ?? 0) + 1) };
}

export type Priority = 'high' | 'medium' | 'low';
export interface Zone {
  id: string;
  name: string;
  /** Silt, m³. */
  volume: number;
  /** Mean silt thickness, metres. */
  thickness: number;
  /** Mean water depth at the full level, before and now, metres. */
  depthBefore: number;
  depthNow: number;
  /** Where to remove silt first, by thickness: 4 m is high, 2.5 m is medium. */
  removal: Priority;
  /** Where to restore depth first, by share lost: 30% is high, 20% is medium. */
  maintenance: Priority;
  /** The zone's deepest point. */
  u: number;
  x: number;
}

/** By distance to the dam over water, km. */
const ZONES: [id: string, name: string, from: number, to: number][] = [
  ['A', 'Near the dam, 0–8 km', 0, 8], ['B', 'Lower lake, 8–20 km', 8, 20], ['C', 'Upper lake, 20–35 km', 20, 35], ['D', 'River end, over 35 km', 35, Infinity],
];
const rank = (value: number, high: number, medium: number): Priority => (value >= high ? 'high' : value >= medium ? 'medium' : 'low');

export function surveyZones(survey: Survey): Zone[] {
  const { dam, silt } = survey;
  return ZONES.map(([id, name, from, to]) => {
    let volume = 0, water = 0, cells = 0, deepest = 0, lowest = Infinity;
    for (let i = 0; i < CELLS; i++) {
      if (!lake[i] || way[i] < from || way[i] >= to || ground[i] >= dam.full) continue;
      volume += silt[i] * CELL_AREA;
      water += dam.full - ground[i];
      cells++;
      if (ground[i] < lowest) { lowest = ground[i]; deepest = i; }
    }
    const thickness = volume / CELL_AREA / cells, depthBefore = water / cells;
    return {
      id, name, volume, thickness, depthBefore, depthNow: depthBefore - thickness,
      removal: rank(thickness, 4, 2.5), maintenance: rank(thickness / depthBefore, 0.3, 0.2),
      u: cellU(Math.floor(deepest / GRID.columns)), x: cellX(deepest % GRID.columns),
    };
  });
}
