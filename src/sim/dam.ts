import type { DamConfig } from '../config/dam';
import { CURVE } from '../config/hirakud.data';

const WATER_WEIGHT = 9810; // N/m³
/** Speed of sound in fresh water at about 20 °C, m/s. */
export const WATER_SOUND_SPEED = 1482;

/** Teaching thresholds, not a dam safety code. */
export const DAM_LIMITS = { sliding: 1.5, overturning: 2 };

/** Loads and safety factors per metre of dam length, at its deepest section. Depths are metres above the foundation. */
export function damLoads(dam: DamConfig, waterDepth: number, siltDepth: number) {
  const { baseWidth, crestWidth } = dam;
  const height = dam.top - dam.foundation;
  const waterLoad = 0.5 * WATER_WEIGHT * waterDepth ** 2;
  const siltLoad = 0.5 * dam.siltWeight * siltDepth ** 2 * dam.siltPressure;
  const uplift = 0.5 * WATER_WEIGHT * waterDepth * baseWidth * dam.uplift;

  // Vertical upstream face: a rectangle under the crest plus a triangle downstream.
  const slope = baseWidth - crestWidth;
  const block = dam.concreteWeight * crestWidth * height;
  const wedge = dam.concreteWeight * 0.5 * slope * height;
  const weight = block + wedge;

  // Moments about the toe.
  const resisting = block * (baseWidth - crestWidth / 2) + wedge * (2 / 3) * slope;
  const overturning = (waterLoad * waterDepth) / 3 + (siltLoad * siltDepth) / 3 + uplift * (2 / 3) * baseWidth;

  const sliding = (dam.baseFriction * (weight - uplift)) / (waterLoad + siltLoad);
  const overturningFactor = resisting / overturning;
  return {
    /** N per metre of dam. */
    waterLoad, siltLoad, uplift, weight,
    /** Safety factors. Infinite when nothing pushes on the dam. */
    sliding, overturning: overturningFactor,
    safe: sliding >= DAM_LIMITS.sliding && overturningFactor >= DAM_LIMITS.overturning,
  };
}

/** Share of the way from the reservoir's lowest point to its full level. */
const filled = (dam: DamConfig, level: number) => Math.max(0, level - CURVE.zero) / (dam.full - CURVE.zero);

/** Water stored at a level, m³, on the original bed. The curve passes through the published storage at both working levels. */
export function storageAt(dam: DamConfig, level: number) {
  return dam.storage * filled(dam, level) ** CURVE.exponent;
}

/** Water level for a stored volume. Inverse of `storageAt`. */
export function levelAt(dam: DamConfig, storage: number) {
  return CURVE.zero + (dam.full - CURVE.zero) * (Math.max(0, storage) / dam.storage) ** (1 / CURVE.exponent);
}

/** Water surface area, m²: the slope of the storage curve. */
export function surfaceAreaAt(dam: DamConfig, level: number) {
  return ((dam.storage * CURVE.exponent) / (dam.full - CURVE.zero)) * filled(dam, level) ** (CURVE.exponent - 1);
}

/** Storage lost to silt at the full level by a year, m³. Straight lines between the published surveys. */
export function siltedBy(dam: DamConfig, year: number) {
  const { surveys } = dam;
  const i = Math.max(1, surveys.findIndex(([y]) => y >= year));
  const [y0, s0] = surveys[i - 1], [y1, s1] = surveys[i];
  return dam.storage - (s0 + ((s1 - s0) * (year - y0)) / (y1 - y0));
}

export type FloodStatus = 'normal' | 'full' | 'overtopped';

/** How level and stored volume relate. */
export interface StorageCurve {
  storage(level: number): number;
  level(storage: number): number;
}

export interface ForecastDay {
  day: number;
  level: number;
  storage: number;
  status: FloodStatus;
}

/**
 * Daily water balance with steady flows in m³/s. Day 0 is the starting level.
 * Uses the original bed unless given another storage curve.
 * Levels above the top are not realistic, only a sign of overtopping.
 */
export function forecastLevels(
  dam: DamConfig, startLevel: number, inflow: number, outflow: number, days: number,
  curve: StorageCurve = { storage: (level) => storageAt(dam, level), level: (storage) => levelAt(dam, storage) },
): ForecastDay[] {
  let storage = curve.storage(startLevel);
  return Array.from({ length: days + 1 }, (_, day) => {
    if (day > 0) storage = Math.max(0, storage + (inflow - outflow) * 86400);
    const level = curve.level(storage);
    return { day, level, storage, status: floodStatus(dam, level) };
  });
}

export function floodStatus(dam: DamConfig, level: number): FloodStatus {
  if (level > dam.top) return 'overtopped';
  return level >= dam.full ? 'full' : 'normal';
}

/** Depth from a sonar echo's round-trip time in seconds, metres. */
export function sonarDepth(echoTime: number, soundSpeed = WATER_SOUND_SPEED) {
  return (soundSpeed * echoTime) / 2;
}

/** Silt gained between two bed surveys on the same grid, m³. Beds are heights in metres. */
export function siltVolume(originalBed: ArrayLike<number>, currentBed: ArrayLike<number>, cellArea: number) {
  if (originalBed.length !== currentBed.length) throw new RangeError('Both surveys must use the same grid.');
  let sum = 0;
  for (let i = 0; i < originalBed.length; i++) sum += currentBed[i] - originalBed[i];
  return sum * cellArea;
}

/** Water held above a surveyed bed at a level, m³. Accounts for silt below the surface only. */
export function storageOverBed(bed: ArrayLike<number>, level: number, cellArea: number) {
  let sum = 0;
  for (let i = 0; i < bed.length; i++) sum += Math.max(0, level - bed[i]);
  return sum * cellArea;
}
