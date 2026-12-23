import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BASELINE, CASING, nozzleFor, type VehicleConfig } from '../src/config/vehicle';
import { NOSE_SHAPES, RANGES } from '../src/design';
import { noseGeometry, ogiveRadius } from '../src/scene/nose';
import { casingOf, nozzleContour, nozzleParts } from '../src/scene/nozzle';
import { Rocket } from '../src/scene/rocket';
import { simulateMotor } from '../src/sim/motor';

const withThroat = (throat: number): VehicleConfig => ({ ...BASELINE, nozzle: nozzleFor(throat) });
const throats = [RANGES.throat.min, 0.016, 0.02, 0.025, RANGES.throat.max];
/** Half angle of the wall between two points, degrees. */
const slope = ([r1, y1]: readonly [number, number], [r2, y2]: readonly [number, number]) =>
  THREE.MathUtils.radToDeg(Math.atan2(Math.abs(r2 - r1), Math.abs(y2 - y1)));

/** Volume of a closed mesh, m³. Negative if it is inside out. */
function volume(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position'), index = g.index!;
  const [a, b, c] = [0, 1, 2].map(() => new THREE.Vector3());
  let sum = 0;
  for (let i = 0; i < index.count; i += 3) {
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(p, index.getX(i + k)));
    sum += a.dot(b.cross(c)) / 6;
  }
  return sum;
}

describe('nozzle', () => {
  it.each(throats)('has the right angles and diameters with a throat of %f m', (throat) => {
    const config = withThroat(throat);
    const { inlet, throat: wall, throatAt, exitAt } = nozzleContour(config);
    expect(slope(inlet[0], inlet[1])).toBeCloseTo(45, 6);
    expect(slope(wall[0], wall[1])).toBeCloseTo(25, 6);
    expect(slope(wall[wall.length - 2], wall[wall.length - 1])).toBeCloseTo(12, 6);
    const narrowest = wall.reduce((m, p) => (p[0] < m[0] ? p : m));
    expect(narrowest[0] * 2).toBeCloseTo(throat, 9);
    expect(narrowest[1]).toBeCloseTo(throatAt, 9);
    expect(wall[wall.length - 1][0] * 2).toBeCloseTo(config.nozzle.exit, 9);
    // It only ever runs aft, and the throat sits inside the rocket.
    [...inlet, ...wall].reduce((above, p) => { expect(p[1]).toBeLessThanOrEqual(above[1]); return p; });
    expect(throatAt).toBeGreaterThan(0);
    expect(exitAt).toBeLessThan(0);
  });

  it.each(throats)('is a solid wall that fits the casing with a throat of %f m', (throat) => {
    const config = withThroat(throat);
    const { nozzle } = nozzleParts(config);
    nozzle.computeBoundingBox();
    expect(nozzle.boundingBox!.max.x).toBeCloseTo(casingOf(config.motor).inner, 4);
    // Every outside point clears the gas side by at least 3.5 mm.
    const { throat: wall } = nozzleContour(config);
    const inner = (y: number) => {
      const i = wall.findIndex((p) => p[1] <= y);
      const [a, b] = [wall[i - 1], wall[i]];
      return a[0] + ((b[0] - a[0]) * (a[1] - y)) / (a[1] - b[1]);
    };
    const ray = new THREE.Raycaster();
    const mesh = new THREE.Mesh(nozzle, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    for (let y = wall[wall.length - 1][1] + 0.001; y < 0.049; y += 0.002) {
      ray.set(new THREE.Vector3(1, y, 0.0001), new THREE.Vector3(-1, 0, 0));
      expect(ray.intersectObject(mesh)[0].point.x - inner(y)).toBeGreaterThan(0.0035);
    }
  });

  it('expands the exhaust to about air pressure at peak chamber pressure', () => {
    const { peakPressure, expansionRatio } = simulateMotor(BASELINE);
    const k = 1.042, p = 101325 / peakPressure;
    const ideal = 1 / (((k + 1) / 2) ** (1 / (k - 1)) * p ** (1 / k) * Math.sqrt(((k + 1) / (k - 1)) * (1 - p ** ((k - 1) / k))));
    expect(expansionRatio / ideal).toBeCloseTo(1, 1);
  });

  it('weighs less in graphite than the 0.7 kg allowed for the nozzle and its ring', () => {
    const { nozzle, ring } = nozzleParts(BASELINE);
    const mass = volume(nozzle) * 1800 + volume(ring) * 7850;
    expect(mass).toBeGreaterThan(0.45);
    expect(mass).toBeLessThan(0.7);
  });

  it('has an aluminium casing and bulkhead that weigh what the flight assumes', () => {
    const rocket = new Rocket(BASELINE);
    rocket.setCutaway(true);
    const { inner, wall } = casingOf(BASELINE.motor), size = (name: string) => {
      const [mesh] = rocket.meshesOf('motor').filter((m) => m.name === name) as THREE.Mesh[];
      mesh.geometry.computeBoundingBox();
      return mesh.geometry.boundingBox!.getSize(new THREE.Vector3()).y;
    };
    const tube = Math.PI * ((inner + wall) ** 2 - inner ** 2), rings = Math.PI * (0.072 ** 2 - (inner + wall) ** 2) * 2 * CASING.ring;
    const metal = 2700 * (tube * size('Casing') + Math.PI * inner ** 2 * size('Bulkhead') + rings);
    const liner = 1400 * Math.PI * (inner ** 2 - (BASELINE.motor.grain.outer / 2) ** 2) * size('Casing liner');
    const { mass } = BASELINE.components.casing;
    expect(metal + liner).toBeGreaterThan(mass * 0.8); // seals and fasteners make up the rest
    expect(metal + liner).toBeLessThan(mass);
    // The cold wall is stronger than the limit used, with 6061-T6 yielding at 240 MPa.
    expect((240e6 * wall) / inner).toBeGreaterThan(BASELINE.motor.burstPressure);
  });
});

describe('nose cone', () => {
  const r = 0.075, length = 0.63;

  it('is a tangent ogive with a rounded tip', () => {
    const radius = ogiveRadius(r, length);
    expect(radius(0)).toBeCloseTo(r, 9);
    expect((radius(0) - radius(0.001)) / 0.001).toBeLessThan(0.002); // meets the body without an edge
    expect(radius(length)).toBeCloseTo(0, 4);
    // Compare with the textbook ogive, away from the tip.
    const rho = (r * r + length * length) / (2 * r);
    for (const y of [0.1, 0.3, 0.5]) expect(radius(y)).toBeCloseTo(Math.sqrt(rho * rho - y * y) + r - rho, 2);
    // Always narrower toward the tip, with no step where the round tip starts.
    for (let y = 0.001; y < length; y += 0.001) {
      expect(radius(y)).toBeLessThan(radius(y - 0.001));
      if (y < length - 0.006) expect(radius(y - 0.001) - radius(y)).toBeLessThan(0.0012);
    }
  });

  it.each(NOSE_SHAPES)('%s: keeps its length, with a shoulder one body diameter long', (shape) => {
    const g = noseGeometry(shape, r, length);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeCloseTo(length, 6);
    expect(g.boundingBox!.min.y).toBeCloseTo(-2 * r, 6);
    expect(g.boundingBox!.max.x).toBeCloseTo(r, 6);
    expect(volume(g)).toBeGreaterThan(0);
    expect(volume(noseGeometry(shape, r, length, true)) / volume(g)).toBeCloseTo(250 / 360, 2);
  });
});

describe('rocket with its parts', () => {
  it('has finite shapes, open and closed', () => {
    for (const noseShape of NOSE_SHAPES) for (const throat of throats) {
      const rocket = new Rocket({ ...withThroat(throat), noseShape });
      for (const open of [true, false]) {
        rocket.setCutaway(open);
        rocket.group.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          for (const name of ['position', 'normal']) {
            expect(o.geometry.getAttribute(name).array.every(Number.isFinite), `${o.name} ${name}`).toBe(true);
          }
        });
      }
    }
  });
});
