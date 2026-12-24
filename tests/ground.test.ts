import * as THREE from 'three';
import { expect, it } from 'vitest';
import { Environment } from '../src/scene/environment';
import { heightAt } from '../src/scene/ground';

it('draws the ground where KSLV lands at the height things rest on', () => {
  // The coarser of the two terrains, for slow devices.
  const environment = new Environment({ rings: 60, segments: 96, grass: 1, shadowMap: 16 });
  const terrain = environment.group.getObjectByName('Terrain')!;
  const ray = new THREE.Raycaster();
  for (let z = 45; z <= 225; z += 7.3) for (const x of [-2, 0, 2]) {
    ray.set(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0));
    expect(Math.abs(ray.intersectObject(terrain)[0].point.y - heightAt(x, z)), `${x}, ${z}`).toBeLessThan(0.03);
  }
});
