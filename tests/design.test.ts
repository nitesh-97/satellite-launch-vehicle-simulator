import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { assess } from '../src/assess';
import { BASELINE, canSatSize } from '../src/config/vehicle';
import { DEFAULT_DESIGN, NOSE_SHAPES, RANGES, decodeDesign, encodeDesign, toVehicle, type Design, type SliderKey } from '../src/design';
import { ogiveRadius } from '../src/scene/nose';
import { Rocket } from '../src/scene/rocket';
import { sizeMotor } from '../src/sizing';

const keys = Object.keys(RANGES) as SliderKey[];

/** Every vertex of every part, in the rocket's space, as one number per part. */
function shape(design: Design) {
  const rocket = new Rocket(toVehicle(design));
  rocket.setCutaway(true);
  rocket.group.updateMatrixWorld(true);
  const parts: string[] = [];
  const v = new THREE.Vector3();
  rocket.group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const p = o.geometry.getAttribute('position');
    let sum = 0;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      expect(Number.isFinite(v.x + v.y + v.z), o.name).toBe(true);
      sum += v.x * 3 + v.y * 5 + v.z * 7 + v.lengthSq();
    }
    parts.push(`${o.name} ${sum.toFixed(5)}`);
  });
  return parts.join('\n');
}
const numbers = (design: Design) => {
  const { motor, flight, cg, cp } = assess(design);
  return [motor.peakPressure, motor.totalImpulse, flight.apogee, flight.landingSpeed, flight.padStability, cg, cp].join();
};

describe('every control', () => {
  it('starts from the baseline vehicle', () => expect(toVehicle(DEFAULT_DESIGN)).toEqual(BASELINE));

  it.each(keys.filter((k) => k !== 'target'))('%s changes both the model and the numbers', (key) => {
    const { min, max } = RANGES[key];
    const changed = { ...DEFAULT_DESIGN, [key]: DEFAULT_DESIGN[key] > (min + max) / 2 ? min : max };
    expect(shape(changed)).not.toBe(shape(DEFAULT_DESIGN));
    expect(numbers(changed)).not.toBe(numbers(DEFAULT_DESIGN));
  });

  it('nose shape changes both', () => {
    expect(new Set(NOSE_SHAPES.map((nose) => shape({ ...DEFAULT_DESIGN, nose }))).size).toBe(3);
    expect(new Set(NOSE_SHAPES.map((nose) => numbers({ ...DEFAULT_DESIGN, nose }))).size).toBe(3);
  });

  it('keeps the motor clear of the parachutes at full length', () => {
    const rocket = new Rocket(toVehicle({ ...DEFAULT_DESIGN, grain: RANGES.grain.max, parachute: RANGES.parachute.max }));
    rocket.setCutaway(true);
    const box = (name: string) => new THREE.Box3().setFromObject(rocket.group.getObjectByName(name)!, true);
    expect(box('Main parachute').min.y).toBeGreaterThan(box('Bulkhead').max.y);
    expect(box('Drogue parachute').min.y).toBeGreaterThan(box('Main parachute').max.y);
    expect(box('Main parachute').max.x).toBeLessThan(0.069); // inside the coupler
    // Nothing stands between a parachute and the opening it leaves by.
    expect(box('Avionics').min.y).toBeGreaterThan(box('Main parachute').max.y);
    expect(box('Avionics').max.y).toBeLessThan(box('Drogue parachute').min.y);
    expect(box('CanSat').min.y).toBeGreaterThan(box('Drogue parachute').max.y);
  });

  it('keeps the CanSat the size and density of a real can, and a fit for its mass', () => {
    for (const payload of [RANGES.payload.min, 0.5, RANGES.payload.max]) for (const nose of NOSE_SHAPES) {
      const { diameter: width, height } = canSatSize(payload);
      expect(payload).toBeLessThanOrEqual(1);
      expect(payload / (Math.PI / 4 * width ** 2 * height)).toBeCloseTo(890, -1);
      expect(width).toBeLessThan(0.146); // ESA's open class, up to 1 kg
      const top = BASELINE.components.payload.cg - height / 2;
      const { noseLength, diameter } = BASELINE;
      const y = noseLength - top, r = diameter / 2;
      const room = { ogive: ogiveRadius(r, noseLength)(y), cone: r * (1 - y / noseLength), ellipse: r * Math.sqrt(1 - (y / noseLength) ** 2) }[nose] * 0.96;
      expect(width / 2 + 0.001, nose).toBeLessThan(room);
    }
  });

  it('gives a finite, explained result at every pair of limits', () => {
    for (const a of keys) for (const b of keys) for (const i of ['min', 'max'] as const) for (const j of ['min', 'max'] as const) {
      const result = assess({ ...DEFAULT_DESIGN, [a]: RANGES[a][i], [b]: RANGES[b][j] });
      expect(Number.isFinite(result.flight.apogee + result.flight.padStability)).toBe(true);
      // Nothing may be rated badly without an explanation.
      if (Object.values(result.ratings).includes('bad')) {
        expect(result.messages.some((m) => m.rating === 'bad' && m.text.length > 40)).toBe(true);
      }
    }
  }, 30000);
});

describe('assessment', () => {
  const ids = (change: Partial<Design>) => assess({ ...DEFAULT_DESIGN, ...change }).messages.map((m) => m.id);

  it('gives the baseline only the mild liftoff hint', () => {
    const { ratings, messages } = assess(DEFAULT_DESIGN);
    expect(messages.map((m) => [m.id, m.rating])).toEqual([['liftoff', 'warn']]);
    expect(ratings).toEqual({ apogee: 'good', liftoff: 'warn', stability: 'good', casing: 'good', landing: 'good' });
  });
  it('never calls a tumbling flight good', () => {
    const { flight, ratings, messages } = assess({ ...DEFAULT_DESIGN, span: 0.1 });
    expect(flight.problems).toContain('unstable');
    expect(ratings).toMatchObject({ stability: 'bad', apogee: 'bad' });
    expect(messages.map((m) => m.id)).not.toContain('apogee'); // more propellant would not help
  });
  it.each([
    ['tiny throat', { throat: 0.012 }, 'burst'],
    ['narrow throat', { throat: 0.0155 }, 'casing'],
    ['weak motor', { throat: 0.03, grain: 0.08 }, 'pressure'],
    ['small fins', { span: 0.12 }, 'stability'],
    ['short grain', { grain: 0.08 }, 'apogee'],
    ['small parachute', { parachute: 0.8 }, 'landing'],
  ])('explains a %s', (_, change, id) => expect(ids(change)).toContain(id));
});

describe('motor sizing', () => {
  it('reaches the target across the whole range, at a safe pressure', () => {
    for (const payload of [0.1, 0.4, 0.7, 1]) for (const target of [700, 1000, 1400, 2000]) {
      const result = assess(sizeMotor({ ...DEFAULT_DESIGN, payload, target }));
      expect(Math.abs(result.flight.apogee / target - 1), `${payload} kg to ${target} m`).toBeLessThan(0.03);
      expect(result.motor.casingSafetyFactor).toBeGreaterThan(2.5);
      expect(result.ratings.liftoff).not.toBe('bad');
    }
  });
});

describe('shared links', () => {
  it('restores a design exactly', () => {
    const design = { ...sizeMotor({ ...DEFAULT_DESIGN, payload: 0.6, target: 1750 }), nose: 'cone' as const, span: 0.215 };
    expect(decodeDesign(encodeDesign(design))).toEqual(design);
    expect(decodeDesign(encodeDesign(DEFAULT_DESIGN))).toEqual(DEFAULT_DESIGN);
  });
  it('ignores damaged links and clamps extreme values', () => {
    for (const bad of [null, '', 'hello', '1-0-5', '2-0-1-1-1-1-1-1-1-1-1-1', '1-9-1-1-1-1-1-1-1-1-1-1', '1-0-<b>']) {
      expect(decodeDesign(bad)).toBeNull();
    }
    const extreme = decodeDesign('1-0-999999-1-0-999999-0-0-0-99999-0-0')!;
    for (const key of keys) {
      expect(extreme[key]).toBeGreaterThanOrEqual(RANGES[key].min);
      expect(extreme[key]).toBeLessThanOrEqual(RANGES[key].max);
    }
  });
});
