import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * The cutaway removes a wedge of the airframe between two fins. Angles run
 * from +X toward +Z, in degrees. The wedge must stay below 180.
 */
export const CUT = { from: 5, to: 115 };

export type Point = readonly [radius: number, height: number];

/**
 * A solid of revolution around Y. Each run is a smooth stretch of the outline,
 * and runs meet at sharp edges. Outer surfaces run upward and inner surfaces
 * downward, and the outline closes itself. `cut` leaves out the cutaway wedge
 * and closes both faces, so the wall thickness shows. Vertex colours make those
 * faces lighter on materials that use them.
 */
export function turned(runs: Point[][], cut = false, segments = 64) {
  const start = cut ? THREE.MathUtils.degToRad(90 - CUT.from) : 0; // lathe angles run from +Z toward +X
  const sweep = cut ? THREE.MathUtils.degToRad(360 - (CUT.to - CUT.from)) : Math.PI * 2;
  const outline = runs.flat();
  const parts: THREE.BufferGeometry[] = [...runs, [outline[outline.length - 1], outline[0]]]
    .filter((run) => run.some(([r, y]) => r !== run[0][0] || y !== run[0][1]))
    .map((run) => new THREE.LatheGeometry(run.map(([r, y]) => new THREE.Vector2(r, y)), segments, start, sweep));
  if (cut) {
    const shape = new THREE.Shape(outline.map(([r, y]) => new THREE.Vector2(r, y)));
    for (const angle of [start, start + sweep]) parts.push(new THREE.ShapeGeometry(shape).rotateY(angle - Math.PI / 2));
  }
  parts.forEach((part, i) => {
    const shade = new Float32Array(part.getAttribute('position').count * 3).fill(cut && i >= parts.length - 2 ? 3.2 : 1);
    part.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  });
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}
