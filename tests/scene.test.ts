import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BASELINE, PAD, type VehicleConfig } from '../src/config/vehicle';
import { dirtAt, heightAt } from '../src/scene/ground';
import { Rocket } from '../src/scene/rocket';

const withFins = (fins: Partial<VehicleConfig['fins']>): VehicleConfig =>
  ({ ...BASELINE, fins: { ...BASELINE.fins, ...fins } });
const boxOf = (rocket: Rocket, name: string) =>
  new THREE.Box3().setFromObject(rocket.group.getObjectByName(name)!, true);

describe('rocket', () => {
  it('matches the 150 mm baseline', () => {
    const rocket = new Rocket(BASELINE);
    const body = boxOf(rocket, 'Body').getSize(new THREE.Vector3());
    expect(body.x).toBeCloseTo(0.15, 4);
    expect(boxOf(rocket, 'Body forward').min.y).toBeCloseTo(boxOf(rocket, 'Body').max.y, 6); // no gap where it opens
    expect(boxOf(rocket, 'Nose').max.y).toBeCloseTo(1.9, 4);
    expect(boxOf(rocket, 'Fin 1').max.x).toBeCloseTo(0.075 + 0.195, 4);
    expect(rocket.group.children.filter((c) => /^Fin \d/.test(c.name))).toHaveLength(3);
  });

  it('follows every fin dimension', () => {
    const rocket = new Rocket(BASELINE);
    rocket.update(withFins({ span: 0.25, root: 0.35, tip: 0.1, sweep: 0.05 }));
    const fin = rocket.group.getObjectByName('Fin 1') as THREE.Mesh;
    fin.geometry.computeBoundingBox();
    expect(fin.geometry.boundingBox!.max.x).toBeCloseTo(0.25, 5);
    expect(fin.geometry.boundingBox!.max.y).toBeCloseTo(0.35, 5);
    const p = fin.geometry.getAttribute('position');
    const tip = Array.from({ length: p.count }, (_, i) => i).filter((i) => p.getX(i) > 0.2499).map((i) => p.getY(i));
    expect(Math.max(...tip)).toBeCloseTo(0.3, 5);
    expect(Math.min(...tip)).toBeCloseTo(0.2, 5);
  });

  it('replaces parts instead of piling them up', () => {
    const rocket = new Rocket(BASELINE);
    const count = rocket.group.children.length;
    for (let i = 0; i < 5; i++) rocket.update(withFins({ span: 0.1 + i * 0.03 }));
    expect(rocket.group.children).toHaveLength(count);
  });

  it('clears the guide rail and pad at every slider limit', () => {
    for (const span of [0.1, 0.26]) for (const root of [0.18, 0.4]) for (const tip of [0.04, 0.18]) for (const sweep of [0, 0.2]) {
      const rocket = new Rocket(withFins({ span, root, tip, sweep }));
      for (const n of [2, 3]) {
        const fin = rocket.group.getObjectByName(`Fin ${n}`) as THREE.Mesh;
        fin.updateWorldMatrix(true, false);
        const p = fin.geometry.getAttribute('position');
        const v = new THREE.Vector3();
        for (let i = 0; i < p.count; i++) {
          v.fromBufferAttribute(p, i).applyMatrix4(fin.matrixWorld);
          expect(Math.abs(v.z)).toBeGreaterThan(PAD.rail.width / 2 + 0.02);
          expect(v.y + PAD.aft).toBeGreaterThan(PAD.slab.height);
        }
      }
    }
  });
});

it('counts the rail only until the upper lug runs off its top', () => {
  const top = PAD.slab.height + PAD.truss.height, lug = boxOf(new Rocket(BASELINE), 'Lug 2').getCenter(new THREE.Vector3());
  expect(PAD.aft + lug.y + BASELINE.railTravel).toBeCloseTo(top, 6);
});

describe('ground', () => {
  it('is flat, bare dirt under the pad', () => {
    for (let x = -1.4; x <= 0.7; x += 0.1) for (let z = -0.8; z <= 0.8; z += 0.1) {
      expect(heightAt(x, z)).toBeCloseTo(0, 6);
      expect(dirtAt(x, z)).toBeGreaterThan(0.99);
    }
  });
});
