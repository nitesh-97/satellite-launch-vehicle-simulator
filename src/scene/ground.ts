/** Shape of the launch site. Pure functions, shared by the terrain, grass and camera. */

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function hash(x: number, z: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Smooth value noise in 0..1. */
export function noise(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const u = smooth(0, 1, x - ix), v = smooth(0, 1, z - iz);
  const top = hash(ix, iz) * (1 - u) + hash(ix + 1, iz) * u;
  const bottom = hash(ix, iz + 1) * (1 - u) + hash(ix + 1, iz + 1) * u;
  return top * (1 - v) + bottom * v;
}

/** Ground height in metres. Flat around the pad, rising to hills. */
export function heightAt(x: number, z: number) {
  const d = Math.hypot(x, z);
  const hills = smooth(28, 170, d);
  const rolling = noise(x * 0.012 + 7.3, z * 0.012 + 2.1) * 34 + noise(x * 0.03, z * 0.03) * 7;
  const bumps = (noise(x * 0.22, z * 0.22) - 0.5) * 0.5 * smooth(5, 16, d);
  return rolling * hills + bumps;
}

/** Middle of the dirt path at this distance from the pad: its x for a given z. */
export const pathAt = (z: number) => Math.sin(z * 0.07) * 5 + z * 0.12;

/** 1 on bare dirt, 0 on grass: a clearing with a path through it. */
export function dirtAt(x: number, z: number) {
  const wobble = (noise(x * 0.55 + 31, z * 0.55) - 0.5) * 2.2;
  const clearing = 1 - smooth(3.4, 5.2, Math.hypot(x * 0.85, z) + wobble);
  const path = 1 - smooth(0.9, 2.1, Math.abs(x - pathAt(z)) + wobble * 0.45);
  return Math.max(clearing, path * (1 - smooth(70, 110, Math.hypot(x, z))));
}
