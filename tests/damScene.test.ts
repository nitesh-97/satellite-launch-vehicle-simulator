import * as THREE from 'three';
import { expect, it } from 'vitest';
import { HIRAKUD } from '../src/config/dam';
import { MissionRun } from '../src/missionRun';
import { DamScene, STRETCH, type DamState } from '../src/scene/dam';
import { simpleParachute } from '../src/scene/parachute';
import { originalBedAt, runSurvey, surveyedSilt } from '../src/sim';

const survey = runSurvey(HIRAKUD, 2000);
const finished = new MissionRun(HIRAKUD, null);
finished.combine();
finished.tick(4);
const state = (change: Partial<DamState> = {}): DamState => ({
  run: finished, survey, look: 'silt', level: 189, original: false, section: null, data: true, water: false, ...change,
});
const triangles = (scene: THREE.Scene) => {
  let sum = 0;
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    sum += ((g.index?.count ?? g.getAttribute('position').count) / 3) * (o instanceof THREE.InstancedMesh ? o.count : 1);
  });
  return sum;
};

it('draws the surveyed bed, not a separate one', () => {
  const dam = new DamScene(HIRAKUD, simpleParachute(), false, new THREE.Scene());
  dam.set(state());
  const { geometry } = dam.scene.getObjectByName('Reservoir map') as THREE.Mesh<THREE.BufferGeometry>;
  const p = geometry.getAttribute('position'), silt = geometry.getAttribute('silt'), land = geometry.getAttribute('land');
  let checked = 0;
  for (let i = 0; i < p.count; i++) {
    if (land.getY(i) < 0.999) continue;
    const u = -p.getZ(i) * 20, x = p.getX(i) * 20 - 2500, bed = originalBedAt(u, x);
    expect(land.getX(i)).toBeCloseTo(bed, 3);
    if (bed < HIRAKUD.top) expect(p.getY(i)).toBeCloseTo((bed - 135) * 3, 3);
    expect(silt.getX(i)).toBeCloseTo(surveyedSilt(survey, u, x), 3);
    checked++;
  }
  expect(checked).toBeGreaterThan(500);
  dam.dispose();
});

it('labels the same priorities as the panel', () => {
  const dam = new DamScene(HIRAKUD, simpleParachute(), false, new THREE.Scene());
  dam.set(state());
  expect(dam.labels().map((l) => l.text)).toEqual(['A, high', 'B, medium', 'C', 'D', 'Hirakud Dam']);
  dam.set(state({ look: 'depth', section: 10000 }));
  expect(dam.labels().map((l) => l.text)).toEqual(['A, medium', 'B, medium', 'C, high', 'D, high', 'Hirakud Dam', 'Cross-section']);
  expect(STRETCH).toBe(60);
  dam.dispose();
});

it('stays within the triangle limits', () => {
  for (const [high, limit] of [[true, 300000], [false, 100000]] as const) {
    const dam = new DamScene(HIRAKUD, simpleParachute(), high, new THREE.Scene());
    expect(triangles(dam.scene)).toBeLessThan(limit);
    dam.dispose();
  }
});
