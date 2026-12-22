// Builds src/config/hirakud.data.ts, a 500 m grid of Hirakud Reservoir:
//   node tools/hirakud.mjs <cache folder>
// Shoreline: OpenStreetMap contributors (ODbL), relation 1931146. Land heights: Terrain Tiles on AWS (SRTM here).
// The bed under the water is NOT surveyed data. It is estimated so that area and storage at every level follow
// the published figures. The same goes for how the silt is spread: only its total and its split at 179.83 m are published.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const cache = process.argv[2] ?? 'hirakud-cache';
mkdirSync(cache, { recursive: true });
const fetched = async (name, url) => {
  const file = join(cache, name);
  if (!existsSync(file)) {
    const response = await fetch(url, { headers: { 'user-agent': 'terrain-build-script/1.0' } });
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  }
  return readFileSync(file);
};

// Published figures: levels in metres above sea level, storage in million m³, area in km².
const FULL = 192.024, LOW = 179.83, TOP = 195.68;
const AREA_FULL = 743, GROSS = 8136, GROSS_2000 = 5896, DEAD = 2318, DEAD_2000 = 5896 - 4823;
// storage = GROSS * ((level - ZERO) / (FULL - ZERO)) ** N passes through all of them (area at LOW: 270 against 274 published).
const solve = (f, target, low, high) => {
  for (let i = 0; i < 60; i++) { const m = (low + high) / 2; if (f(m) < target) low = m; else high = m; }
  return (low + high) / 2;
};
const N = solve((n) => n * Math.log(1 - ((FULL - LOW) * AREA_FULL) / (n * GROSS)), Math.log(DEAD / GROSS), 2, 20);
const RISE = (N * GROSS) / AREA_FULL, ZERO = FULL - RISE;

// Local axes: x along the dam, u upstream. Looking upstream, +x is to the right.
const ends = [[21.5164, 83.8516], [21.543, 83.887]];
const lat0 = (ends[0][0] + ends[1][0]) / 2, lon0 = (ends[0][1] + ends[1][1]) / 2;
const north = 110.75, east = 111.32 * Math.cos((lat0 * Math.PI) / 180);
const alongE = (ends[1][1] - ends[0][1]) * east, alongN = (ends[1][0] - ends[0][0]) * north;
const damLength = Math.hypot(alongE, alongN);
const R = [alongE / damLength, alongN / damLength], U = [-R[1], R[0]];
const toLocal = (lat, lon) => {
  const e = (lon - lon0) * east, n = (lat - lat0) * north;
  return [e * R[0] + n * R[1], e * U[0] + n * U[1]];
};
const toGlobe = (x, u) => [lat0 + (x * R[1] + u * U[1]) / north, lon0 + (x * R[0] + u * U[0]) / east];

const lake = JSON.parse(await fetched('nom.json', 'https://nominatim.openstreetmap.org/search?q=Hirakud+Reservoir&format=json&polygon_geojson=1&limit=5'))
  .find((e) => e.osm_id === 1931146).geojson.coordinates.map((ring) => ring.map(([lon, lat]) => toLocal(lat, lon)));

const CELL = 0.5;
const shore = lake[0];
const min = (k) => Math.min(...shore.map((p) => p[k])), max = (k) => Math.max(...shore.map((p) => p[k]));
const x0 = Math.floor(min(0) - 4), x1 = Math.ceil(max(0) + 4), u0 = -8, u1 = Math.ceil(max(1) + 4);
const columns = (x1 - x0) / CELL, rows = (u1 - u0) / CELL;
const cells = rows * columns;
const at = (r, c) => r * columns + c;
const xOf = (c) => x0 + (c + 0.5) * CELL, uOf = (r) => u0 + (r + 0.5) * CELL;

// Share of each cell inside the shoreline, from 5 scan lines a cell.
const wet = new Float64Array(cells);
for (let s = 0; s < rows * 5; s++) {
  const u = u0 + ((s + 0.5) * CELL) / 5;
  const cuts = [];
  for (const ring of lake) for (let i = 1; i < ring.length; i++) {
    const [ax, au] = ring[i - 1], [bx, bu] = ring[i];
    if (au > u !== bu > u) cuts.push(ax + ((u - au) / (bu - au)) * (bx - ax));
  }
  cuts.sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i += 2) {
    for (let c = Math.max(0, Math.floor((cuts[i] - x0) / CELL)); c < columns && x0 + c * CELL < cuts[i + 1]; c++) {
      const left = x0 + c * CELL;
      wet[at(Math.floor(s / 5), c)] += Math.max(0, Math.min(cuts[i + 1], left + CELL) - Math.max(cuts[i], left)) / CELL / 5;
    }
  }
}

// Land height, the mean of 16 samples a cell.
const Z = 10, tiles = new Map();
const mercator = (lat, lon) => [((lon + 180) / 360) * 2 ** Z * 256, ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z * 256];
const sample = async (lat, lon) => {
  const [px, py] = mercator(lat, lon).map(Math.floor);
  const key = `${px >> 8}_${py >> 8}`;
  if (!tiles.has(key)) {
    const png = await fetched(`t_${key}.png`, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${px >> 8}/${py >> 8}.png`);
    tiles.set(key, await sharp(png).removeAlpha().raw().toBuffer());
  }
  const i = ((py & 255) * 256 + (px & 255)) * 3, t = tiles.get(key);
  return t[i] * 256 + t[i + 1] + t[i + 2] / 256 - 32768;
};
const land = new Float64Array(cells);
for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) {
  let sum = 0;
  for (let i = 0; i < 16; i++) sum += await sample(...toGlobe(xOf(c) + ((i % 4) - 1.5) * CELL / 4, uOf(r) + (Math.floor(i / 4) - 1.5) * CELL / 4));
  land[at(r, c)] = sum / 16;
}
const water = Array.from(land).filter((_, i) => wet[i] > 0.99).sort((a, b) => a - b);
const seen = water[water.length >> 1];

const steps = [-1, 0, 1].flatMap((r) => [-1, 0, 1].map((c) => [r, c])).filter(([r, c]) => r || c);
/** Shortest way in km from the starting cells through allowed ones. */
const spread = (start, allowed) => {
  const d = new Float64Array(cells).fill(Infinity);
  let front = [...start];
  for (const i of front) d[i] = 0;
  while (front.length) {
    const next = new Set();
    for (const i of front) for (const [dr, dc] of steps) {
      const r = Math.floor(i / columns) + dr, c = (i % columns) + dc;
      if (r < 0 || c < 0 || r >= rows || c >= columns) continue;
      const j = at(r, c), far = d[i] + CELL * Math.hypot(dr, dc);
      if (allowed(j) && far < d[j] - 1e-9) { d[j] = far; next.add(j); }
    }
    front = [...next];
  }
  return d;
};
const all = Array.from({ length: cells }, (_, i) => i);
const inLake = (i) => wet[i] >= 0.5;
const fromDam = spread(all.filter((i) => inLake(i) && uOf(Math.floor(i / columns)) < 0.8 && Math.abs(xOf(i % columns)) < damLength / 2), inLake);
const pool = all.filter((i) => inLake(i) && fromDam[i] < Infinity);
const isPool = new Set(pool);
const fromShore = spread(all.filter((i) => !inLake(i) && (uOf(Math.floor(i / columns)) > 1 || Math.abs(xOf(i % columns)) > damLength / 2 - 0.3)), () => true);
const longest = Math.max(...pool.map((i) => fromDam[i]));

// Deepest near the dam and away from the shore.
let score = new Float64Array(cells);
for (const i of pool) {
  const wide = 1.5 + 2.5 * Math.min(1, fromDam[i] / 8); // the valley narrows towards the dam
  score[i] = (1 - (0.8 * fromDam[i]) / longest) * (0.25 + 0.75 * Math.sqrt(Math.min(1, fromShore[i] / wide)));
}
for (let pass = 0; pass < 2; pass++) {
  const smooth = score.slice();
  for (const i of pool) {
    let sum = score[i] * 2, n = 2;
    for (const [r, c] of steps) if (isPool.has(i + r * columns + c)) { sum += score[i + r * columns + c]; n++; }
    smooth[i] = sum / n;
  }
  score = smooth;
}
const order = [...pool].sort((a, b) => score[b] - score[a]);

// Then the shore that floods as the water rises: nearest and lowest land first, never below today's water.
const beyond = spread(pool, () => true);
const allowance = AREA_FULL * ((TOP - ZERO) / RISE) ** (N - 1) - order.length * CELL ** 2;
order.push(...all.filter((i) => !isPool.has(i) && land[i] >= seen - 0.5 && beyond[i] < 3 && uOf(Math.floor(i / columns)) > 0.5)
  .sort((a, b) => land[a] + 6 * beyond[a] - land[b] - 6 * beyond[b]).slice(0, Math.round(allowance / CELL ** 2)));

const bed = land.map((h) => (h >= seen - 0.5 ? Math.max(h, TOP + 1.5) : h));
const isLake = new Uint8Array(cells);
order.forEach((i, k) => {
  bed[i] = ZERO + RISE * (((k + 0.5) * CELL ** 2) / AREA_FULL) ** (1 / (N - 1));
  isLake[i] = 1;
});
// Low land beyond the dam and dykes gets a bank, so that the water has an edge.
for (const i of all) {
  if (isLake[i] || bed[i] > TOP) continue;
  if (steps.some(([r, c]) => isLake[i + r * columns + c])) bed[i] = TOP + 0.4;
}

// Silt by 2000: b metres everywhere under water, thinning out at the shore, plus up to a metres more in the deepest part.
const thickness = (a, b) => order.map((i) => {
  const deep = Math.max(0, LOW - bed[i]) / (LOW - ZERO), under = Math.max(0, FULL - 0.6 - bed[i]);
  return Math.min(under * 0.8, b * Math.min(1, under / 6) + a * deep ** 0.6);
});
const lost = (t, level) => order.reduce((sum, i, k) => sum + Math.min(t[k], Math.max(0, level - bed[i])), 0) * CELL ** 2;
const bFor = (a) => solve((b) => lost(thickness(a, b), FULL), GROSS - GROSS_2000, 0, 40);
const a = solve((v) => lost(thickness(v, bFor(v)), LOW), DEAD - DEAD_2000, 0, 40);
const silt = thickness(a, bFor(a));

const base64 = (values) => Buffer.from(Uint16Array.from(values, (v) => Math.round(v)).buffer).toString('base64');
const siltGrid = new Float64Array(cells), wayGrid = new Float64Array(cells);
order.forEach((i, k) => { siltGrid[i] = silt[k]; });
const away = spread(pool.filter((i) => fromDam[i] === 0), (i) => !!isLake[i]);
order.forEach((i) => { wayGrid[i] = Math.min(600, away[i] * 10) + 1; });
writeFileSync('src/config/hirakud.data.ts', `// Made by tools/hirakud.mjs. Do not edit.
// Shoreline © OpenStreetMap contributors (ODbL). Land heights: Terrain Tiles on AWS. The bed under water is estimated.
/** Grid of ${CELL * 1000} m cells. Rows go upstream from \`u\`, columns across from \`x\`; both in metres from the middle of the dam. */
export const GRID = { cell: ${CELL * 1000}, rows: ${rows}, columns: ${columns}, u: ${u0 * 1000}, x: ${x0 * 1000} };
export const CURVE = { zero: ${ZERO.toFixed(4)}, exponent: ${N.toFixed(5)} };
/** Little-endian Uint16 in base64: height in cm above 100 m, silt by 2000 in cm, and 1 + distance to the dam by water in 100 m (0 is not reservoir). */
export const BED = '${base64(bed.map((v) => Math.max(0, v - 100) * 100))}';
export const SILT = '${base64(siltGrid.map((v) => v * 100))}';
export const WAY = '${base64(wayGrid)}';
`);
console.log({ N, ZERO, damLength, rows, columns, pool: pool.length / 4, seen, lake: order.length / 4, longest, deepest: bed[order[0]], a, b: bFor(a),
  siltMax: Math.max(...silt), lostFull: lost(silt, FULL), lostLow: lost(silt, LOW), atDam: pool.filter((i) => fromDam[i] === 0).map((i) => [xOf(i % columns), +bed[i].toFixed(0), +siltGrid[i].toFixed(1)]).join(' ') });
const shades = ' .:-=+*#%@';
for (let r = rows - 1; r >= 0; r -= 3) console.log(Array.from({ length: Math.floor(columns / 2) }, (_, c) => { const i = at(r, c * 2); return isLake[i] ? shades[Math.min(9, 1 + Math.floor((FULL - bed[i]) / 5))] ?? '.' : bed[i] < TOP ? '_' : ' '; }).join(''));
