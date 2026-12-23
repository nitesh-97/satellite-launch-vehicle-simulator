import * as THREE from 'three';
import type { DamConfig } from '../config/dam';
import { LAUNCH_SITE } from '../config/site';
import { BASELINE, PAD, canSatSize } from '../config/vehicle';
import type { MissionRun } from '../missionRun';
import { GRID, lakeAt, originalBedAt, reachAt, surveyedSilt, surveyZones, type Priority, type Survey } from '../sim';
import { HORIZON, SUN, seeded } from './environment';
import { noise } from './ground';
import type { Label } from './labels';
import { Parachute, type ParachuteShape } from './parachute';
import type { Viewer } from './viewer';

export type DamCamera = 'dam' | 'cansat' | 'above';
/** What the bed's colours show. */
export type DamLook = 'natural' | 'silt' | 'depth';

/** One hue from light to dark, on bands that the panel's legend repeats. */
export const DEPTH_COLORS = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#256abf', '#184f95', '#104281', '#0d366b'];
export const DEPTH_BAND = 5; // metres
export const SILT_COLORS = ['#f9d9b8', '#efb27c', '#dd8747', '#b75f20', '#7f3b0c'];
export const SILT_BAND = 2;
/** The map of the whole reservoir: metres to a unit across, and units to a metre of height. */
const MAP = { across: 20, up: 3, base: 135, x: -2500 };
/** How much taller than real the map draws heights. */
export const STRETCH = MAP.across * MAP.up;
/** Height above sea level of y = 0 at the dam site, and of the river below the dam. */
const DATUM = 150, RIVER = 153;
/** Concrete parts of the dam, metres along it. Traced from the map; the gates in them are the published ones. */
const SPILLWAYS = [{ from: 630, gates: 21, sluices: 40 }, { from: -2000, gates: 13, sluices: 24 }];
const BAY = 19, POWER = { from: -2350, to: -2000 }, END = 2350;

const UP = new THREE.Vector3(0, 1, 0);
const PRIORITY: Record<Priority, string> = { high: 'high', medium: 'medium', low: 'low' };

export interface DamState {
  run: MissionRun;
  survey: Survey;
  look: DamLook;
  /** Water level, metres above sea level. */
  level: number;
  /** Shows the bed before any silt. */
  original: boolean;
  /** Distance of the marked cross-section from the dam, or null. */
  section: number | null;
  /** Shows the map of the whole reservoir instead of the dam site. */
  data: boolean;
  /** Draws the water on the map. */
  water: boolean;
}

/**
 * Two places in one scene: the dam site at real size, where the CanSat lands, and a map of the whole
 * 55 km reservoir with its heights stretched. World x is along the dam and −z is upstream in both.
 */
export class DamScene {
  readonly scene = new THREE.Scene();
  camera: DamCamera = 'dam';
  private readonly site = new THREE.Group();
  private readonly map = new THREE.Group();
  private readonly uniforms = {
    look: { value: 0 }, level: { value: 189 }, fill: { value: 1 }, section: { value: -1e6 }, time: { value: 0 },
    depthColors: { value: DEPTH_COLORS.map((c) => rawColor(c)) }, siltColors: { value: SILT_COLORS.map((c) => rawColor(c)) },
  };
  private readonly bed: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly water: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly satellite = new THREE.Group();
  private readonly chute: Parachute;
  private readonly beam: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly track: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly others: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private readonly fog = new THREE.Fog(HORIZON, 2500, 19000);
  private state: DamState | null = null;
  private shownSurvey: Survey | null = null;
  private shownRun: MissionRun | null = null;
  private goal: { position: THREE.Vector3; target: THREE.Vector3; jump: boolean } | null = null;
  private aspect = 0;
  private time = 0;

  constructor(private readonly dam: DamConfig, shape: ParachuteShape, high: boolean, sky: THREE.Scene) {
    this.scene.background = sky.background;
    this.scene.environment = sky.environment;
    this.scene.environmentIntensity = sky.environmentIntensity;
    this.scene.fog = this.fog;
    const sun = new THREE.DirectionalLight(0xfff3de, 3.1);
    sun.target.position.set(SPILLWAYS[0].from + 200, 20, 0);
    sun.position.copy(SUN).multiplyScalar(900).add(sun.target.position);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(high ? 2048 : 1024);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.6;
    Object.assign(sun.shadow.camera, { left: -560, right: 560, top: 420, bottom: -420, near: 100, far: 1900 });
    this.scene.add(sun, sun.target, this.site, this.map);

    const step = high ? 50 : 75, outer = high ? 16 : 11;
    const xs = axis(-2700, 2700, step, outer), us = axis(-900, 900, step, outer);
    const river = new THREE.Mesh(new THREE.PlaneGeometry(9000, 12000).rotateX(-Math.PI / 2).translate(0, RIVER - DATUM, 6040), this.waterMaterial());
    river.name = 'River';
    const water = this.makeWater(xs, us, this.waterMaterial(), (x, u) => [x, 0, -u]);
    water.position.y = dam.surveyLevel - DATUM;
    this.site.add(this.makeLand('Dam site', xs, us, (x, u) => siteLand(u, x) - DATUM, 1, 1), water, river, this.makeTrees(high ? 1400 : 450), this.makeDam(), this.makePad());

    const fine = high ? GRID.cell / 2 : GRID.cell; // half cells give a smoother shoreline
    const mapXs = axis(cellAt(GRID.x), cellAt(GRID.x + GRID.columns * GRID.cell) - GRID.cell, fine, 9);
    const mapUs = axis(cellAt(GRID.u), cellAt(GRID.u + GRID.rows * GRID.cell) - GRID.cell, fine, 9);
    this.bed = this.makeLand('Reservoir map', mapXs, mapUs, (x, u) => mapLand(dam, u, x), MAP.across, MAP.up);
    this.water = this.makeWater(mapXs, mapUs, new THREE.MeshStandardMaterial({ color: 0x2b6f86, roughness: 0.3, transparent: true, opacity: 0.72 }), (x, u) => this.onMap(x, u, MAP.base).toArray());
    const wall = new THREE.Mesh(new THREE.BoxGeometry((END * 2) / MAP.across, (dam.top - 150) * MAP.up, 7), new THREE.MeshStandardMaterial({ color: 0xd9d6cc, roughness: 0.9 }));
    wall.position.copy(this.onMap(0, 0, (dam.top + 150) / 2 + 1.5));
    this.map.add(this.bed, this.water, wall);

    this.chute = new Parachute('CanSat parachute', 0x3f86e8, shape);
    this.chute.setDiameter(0.74);
    this.makeSatellite();
    this.beam = this.makeBeam();
    const dots = (color: number, size: number) => {
      const points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color, size, sizeAttenuation: false, fog: false }));
      points.frustumCulled = false;
      points.visible = false;
      return points;
    };
    this.track = dots(0xffd23f, 5);
    this.others = dots(0xffffff, 3);
    this.scene.add(this.satellite, this.chute.group, this.beam);
    this.site.add(this.track);
    this.map.add(this.others);
  }

  setShape(shape: ParachuteShape) { this.chute.setShape(shape); }

  set(state: DamState) {
    const { survey, run } = state;
    if (survey !== this.shownSurvey) {
      this.shownSurvey = survey;
      this.fillBed(survey);
      this.others.geometry.dispose();
      this.others.geometry = this.dots(survey.lines.flat().map(({ u, x }) => this.onMap(x, u, this.dam.surveyLevel + 1)));
    }
    if (run !== this.shownRun) {
      this.shownRun = run;
      this.track.geometry.dispose();
      this.track.geometry = this.dots(run.readings.map(({ u, x }) => new THREE.Vector3(x, this.dam.surveyLevel - DATUM + 0.15, -u)));
    }
    const first = !this.state;
    this.state = state;
    if (first) this.uniforms.level.value = state.level;
    this.uniforms.look.value = { natural: 0, depth: 1, silt: 2 }[state.look];
    this.uniforms.section.value = state.section ?? -1e6;
    this.site.visible = !state.data;
    this.map.visible = state.data;
    this.water.visible = state.water;
    // The map is seen from far off, where the site's haze would hide it.
    this.fog.near = state.data ? 6500 : 2500;
    this.fog.far = state.data ? 17000 : 19000;
  }

  /** Flies to a preset. `jump` cuts straight to it. */
  look(camera: DamCamera, jump: boolean) {
    this.camera = camera;
    this.goal = { position: new THREE.Vector3(), target: new THREE.Vector3(), jump };
    this.aspect = 0;
  }

  /** The visitor has moved the camera. */
  release() { this.goal = null; }

  update(viewer: Viewer, dt: number) {
    const { state, uniforms } = this;
    if (!state) return;
    const still = viewer.stillness.matches;
    const ease = still ? 1 : 1 - Math.exp(-dt * 4);
    if (!still) this.time += dt;
    uniforms.time.value = this.time % 1000;
    uniforms.level.value += (state.level - uniforms.level.value) * ease;
    uniforms.fill.value += ((state.original ? 0 : 1) - uniforms.fill.value) * ease;
    this.water.position.y = (uniforms.level.value - MAP.base) * MAP.up;
    this.moveSatellite(state.run, still);
    this.film(viewer, state.run, dt);
  }

  labels(): Label[] {
    const { state } = this;
    if (!state) return [];
    const list: Label[] = [];
    const add = (id: string, text: string, position: THREE.Vector3, side: Label['side'], strong = false) => list.push({ id, text, side, strong, position });
    const { run, survey } = state;
    if (!state.data) {
      if (this.satellite.visible) {
        add('sat', run.taken ? `CanSat, ${run.readings[run.taken - 1].depth.toFixed(1)} m deep here` : 'CanSat', this.satellite.position.clone(), 'right');
      }
      if (this.camera === 'dam') add('name', this.dam.name, new THREE.Vector3(SPILLWAYS[0].from, this.dam.top - DATUM, 0), 'left');
      add('pad', 'Launch site', padPlace().setY(padPlace().y + PAD.truss.height), 'right');
      return list;
    }
    if (run.phase !== 'combined') return list;
    const { level } = this.uniforms;
    if (state.water) {
      const { top, full } = this.dam;
      for (const [id, name, at] of [['crest', 'Top of the dam', top], ['full', 'Full', full]] as const) {
        add(id, `${name}, ${at.toFixed(1)} m`, this.onMap(END, 0, at), 'right', level.value >= at - 0.02);
      }
      add('now', `Water, ${Math.min(top, state.level).toFixed(1)} m`, this.onMap(-4000, 9000, level.value), 'left');
      return list;
    }
    for (const z of surveyZones(survey)) {
      const u = Math.max(z.u, 2500); // clear of the dam, which would hide it
      const priority = state.look === 'silt' ? z.removal : z.maintenance;
      const text = priority === 'low' || state.original ? z.id : `${z.id}, ${PRIORITY[priority]}`;
      add(z.id, text, this.onMap(z.x, u, originalBedAt(u, z.x) + z.thickness), z.id < 'C' ? 'left' : 'right', priority === 'high' && !state.original);
    }
    add('dam', this.dam.name, this.onMap(END * 0.6, 0, this.dam.top), 'right');
    if (state.section !== null) add('section', 'Cross-section', this.onMap(reachAt(state.section).right, state.section, this.dam.top), 'right');
    return list;
  }

  dispose() {
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        if (o.parent !== this.chute.group) o.geometry.dispose(); // the canopy belongs to the launch scene
        for (const m of [o.material].flat() as THREE.Material[]) m.dispose();
      }
      if (o instanceof THREE.InstancedMesh || o instanceof THREE.DirectionalLight) o.dispose();
    });
    this.chute.dispose();
  }

  /** A place in the reservoir, on the map. */
  private onMap(x: number, u: number, height: number) {
    return new THREE.Vector3((x - MAP.x) / MAP.across, (height - MAP.base) * MAP.up, -u / MAP.across);
  }

  /** Land on a grid. `height` gives y; `across` and `up` say how the scale differs from real. */
  private makeLand(name: string, xs: number[], us: number[], height: (x: number, u: number) => number, across: number, up: number) {
    const site = across === 1;
    const position: number[] = [], bed: number[] = [], lake: number[] = [], upstream: number[] = [], index: number[] = [];
    us.forEach((u, i) => xs.forEach((x, j) => {
      position.push(site ? x : (x - MAP.x) / across, height(x, u), -u / across);
      bed.push(site ? siteLand(u, x) : originalBedAt(u, x));
      lake.push(lakeAt(u, x));
      upstream.push(u);
      if (i && j) {
        const a = (i - 1) * xs.length + j - 1, b = a + xs.length;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    geometry.setAttribute('land', new THREE.Float32BufferAttribute(bed.flatMap((v, i) => [v, lake[i], upstream[i]]), 3));
    geometry.setAttribute('silt', new THREE.Float32BufferAttribute(new Float32Array(position.length / 3), 1));
    geometry.setAttribute('siltNormal', geometry.getAttribute('normal').clone());

    const material = new THREE.MeshStandardMaterial({ roughness: 1 });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float silt;
          attribute vec3 siltNormal;
          attribute vec3 land;
          uniform float fill;
          varying vec3 vLand;
          varying vec3 vPlace;
          varying float vSilt;`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = normalize(mix(normal, siltNormal, fill));')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vSilt = silt * fill;
          transformed.y += vSilt * ${up.toFixed(1)};
          vPlace = transformed * ${across.toFixed(1)};
          // Bed above sea level, share of reservoir, metres upstream.
          vLand = vec3(land.x + vSilt, land.yz);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vLand;
          varying vec3 vPlace;
          varying float vSilt;
          uniform float look, level, section;
          uniform vec3 depthColors[${DEPTH_COLORS.length}];
          uniform vec3 siltColors[${SILT_COLORS.length}];
          float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float gNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y);
          }
          // A line about 1.3 pixels wide wherever v crosses a whole number.
          float lineAt(float v) { return 1.0 - smoothstep(0.5, 1.3, abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-5)); }`)
        .replace('#include <map_fragment>', `
          vec2 ground = vPlace.xz${site ? '' : ' * 0.12'};
          float patches = gNoise(ground * 0.011) * 0.6 + gNoise(ground * 0.06) * 0.4;
          vec3 turf = mix(vec3(0.085, 0.19, 0.03), vec3(0.21, 0.30, 0.065), patches);
          turf = mix(turf, vec3(0.05, 0.11, 0.03), smoothstep(0.55, 0.7, gNoise(ground * 0.0045 + 3.0)) * 0.7);
          vec3 mud = mix(vec3(0.33, 0.25, 0.15), vec3(0.42, 0.34, 0.22), gNoise(ground * 0.05));
          // Bare ground in the reservoir, and along the river below the dam.
          float bare = max(smoothstep(0.25, 0.6, vLand.y), ${site ? '1.0 - smoothstep(153.6, 155.6, vLand.x + gNoise(ground * 0.03) * 2.0)' : '0.0'});
          diffuseColor.rgb = mix(turf, mud, bare);`)
        // Data colours go in after tone mapping, so they match the legend.
        .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
          if (look > 0.5 && vLand.y > 0.5) {
            float lit = 0.66;
            #if NUM_DIR_LIGHTS > 0
              lit += 0.42 * max(0.0, dot(normal, directionalLights[0].direction));
            #endif
            vec3 data = vec3(0.0);
            float covered = 0.0;
            if (look < 1.5) {
              float depth = level - vLand.x;
              covered = step(0.0, depth);
              data = depthColors[int(clamp(floor(depth / ${DEPTH_BAND.toFixed(1)}), 0.0, ${(DEPTH_COLORS.length - 1).toFixed(1)}))];
              data = mix(data, depth < 17.5 ? vec3(0.05, 0.16, 0.32) : vec3(0.8, 0.9, 1.0), lineAt(depth / 2.5) * (abs(fract(depth / 5.0) - 0.5) > 0.25 ? 0.75 : 0.3));
            } else {
              covered = step(0.15, vSilt);
              data = siltColors[int(clamp(floor(vSilt / ${SILT_BAND.toFixed(1)}), 0.0, ${(SILT_COLORS.length - 1).toFixed(1)}))];
            }
            gl_FragColor.rgb = mix(gl_FragColor.rgb, data * lit, covered);
          }
          if (vLand.y > 0.5) {
            float width = max(110.0, 1.5 * fwidth(vLand.z));
            float off = abs(vLand.z - section);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.05), 1.0 - step(width * 1.7, off));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.85, 0.2), 1.0 - step(width, off));
          }`);
    };
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  /** Puts the surveyed silt on the map's bed. */
  private fillBed(survey: Survey) {
    const { geometry } = this.bed;
    const position = geometry.getAttribute('position'), silt = geometry.getAttribute('silt');
    const raised = new THREE.BufferGeometry();
    const copy = position.clone();
    for (let i = 0; i < position.count; i++) {
      const amount = surveyedSilt(survey, -position.getZ(i) * MAP.across, position.getX(i) * MAP.across + MAP.x);
      silt.setX(i, amount);
      copy.setY(i, position.getY(i) + amount * MAP.up);
    }
    raised.setAttribute('position', copy);
    raised.setIndex(geometry.index);
    raised.computeVertexNormals();
    (geometry.getAttribute('siltNormal') as THREE.BufferAttribute).copyArray(raised.getAttribute('normal').array).needsUpdate = true;
    silt.needsUpdate = true;
    raised.dispose();
  }

  /** A flat sheet over the reservoir only: the land below the dam is lower than the water. */
  private makeWater(xs: number[], us: number[], material: THREE.MeshStandardMaterial, place: (x: number, u: number) => number[]) {
    const position: number[] = [], normal: number[] = [], lake: number[] = [], index: number[] = [];
    us.forEach((u, i) => xs.forEach((x, j) => {
      position.push(...place(x, u));
      normal.push(0, 1, 0);
      lake.push(lakeAt(u, x));
      const a = (i - 1) * xs.length + j - 1, b = a + xs.length;
      if (i && j && Math.max(lake[a], lake[a + 1], lake[b], lake[b + 1]) > 0.4) index.push(a, a + 1, b, a + 1, b + 1, b);
    }));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    geometry.setAttribute('lake', new THREE.Float32BufferAttribute(lake, 1));
    geometry.setIndex(index);
    const waves = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      waves.call(material, shader, renderer);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float lake;\nvarying float vLake;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLake = lake;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vLake;')
        .replace('#include <map_fragment>', 'if (vLake < 0.47) discard;');
    };
    material.customProgramCacheKey = () => `lake ${waves}`;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'Water';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  private waterMaterial() {
    const material = new THREE.MeshStandardMaterial({ color: 0x1c4a52, roughness: 0.09, metalness: 0.1, transparent: true, opacity: 0.86 });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.time = this.uniforms.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWater;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWater = position.xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec2 vWater;
          uniform float time;
          float wHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.0); }
          float wNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y);
          }
          // Slope of one layer of waves. Irregular, so no grid shows, and gone where it would be finer than a pixel.
          vec2 waves(vec2 p, float size, vec2 drift, float pixel) {
            vec2 q = mat2(0.8, -0.6, 0.6, 0.8) * p / size + drift * time;
            q.x *= 0.55; // longer along the wind
            float h = wNoise(q);
            return vec2(wNoise(q + vec2(0.2, 0.0)) - h, wNoise(q + vec2(0.0, 0.2)) - h) * (1.0 - smoothstep(0.15, 0.6, pixel / size));
          }`)
        .replace('#include <normal_fragment_maps>', `
          vec2 w = vWater;
          float pixel = max(length(dFdx(w)), length(dFdy(w)));
          vec2 tilt = 0.45 * waves(w, 0.35, vec2(0.5, 1.1), pixel) + 0.4 * waves(w, 1.1, vec2(-0.3, 0.7), pixel)
                    + 0.28 * waves(w, 5.0, vec2(0.12, 0.3), pixel) + 0.16 * waves(w, 24.0, vec2(-0.03, 0.08), pixel)
                    + 0.1 * waves(w, 130.0, vec2(0.006, 0.02), pixel);
          normal = normalize(normal + mat3(viewMatrix) * vec3(tilt.x, 0.0, tilt.y));`);
    };
    return material;
  }

  private makeDam() {
    const { top: TOP, full } = this.dam;
    const top = TOP - DATUM;
    const group = new THREE.Group();
    group.name = 'Dam';
    const concrete = new THREE.MeshStandardMaterial({ color: 0xb9b6ac, roughness: 0.92 });
    concrete.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vDam;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDam = position;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vDam;
          float dHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
          float joint(float v, float every, float wide) {
            float w = max(wide, fwidth(v));
            return (1.0 - smoothstep(w * 0.5, w, abs(fract(v / every - 0.5) - 0.5) * every)) * wide / w;
          }`)
        .replace('#include <map_fragment>', `
          // Poured blocks, 20 m wide in 2.5 m lifts, streaked by rain.
          vec2 block = vec2(floor(vDam.x / 20.0), floor(vDam.y / 2.5));
          float streak = dHash(vec2(floor(vDam.x * 0.9), 3.0)) * smoothstep(0.0, 40.0, 40.0 - vDam.y + 12.0);
          diffuseColor.rgb *= 0.93 + 0.07 * dHash(block) - 0.13 * streak;
          diffuseColor.rgb *= 1.0 - 0.45 * joint(vDam.x, 20.0, 0.35) - 0.22 * joint(vDam.y, 2.5, 0.2);`);
    };
    const steel = new THREE.MeshStandardMaterial({ color: 0x2f7d3a, roughness: 0.5, metalness: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x23211d, roughness: 1 });
    const grass = mottled(0x5d7a35, 0x8a8a4c, 0.06);
    const stone = mottled(0x8d8373, 0xa79c8a, 0.7);
    const road = new THREE.MeshStandardMaterial({ color: 0x55534d, roughness: 0.95 });
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    /** A slice through the dam, points as [downstream, up], drawn from one end to the other. */
    const slice = (points: [number, number][], from: number, to: number) => new THREE.ExtrudeGeometry(
      new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y))), { depth: to - from, bevelEnabled: false },
    ).rotateY(-Math.PI / 2).translate(to, 0, 0);
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const repeat = (geometry: THREE.BufferGeometry, material: THREE.Material, at: THREE.Vector3[]) => {
      const mesh = new THREE.InstancedMesh(geometry, material, at.length);
      at.forEach((p, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p)));
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    };

    // Earth banks, stone towards the water and grass on the other side.
    const foot = -6, up = -4 - (top - foot) * 2.5, down = 14 + (top - foot) * 2.2;
    const [left, right] = SPILLWAYS;
    const leftEnd = left.from + left.gates * BAY, rightEnd = right.from + right.gates * BAY;
    for (const [from, to] of [[rightEnd, left.from], [leftEnd, END]]) {
      add(slice([[up, foot], [4, foot], [4, top], [-4, top]], from, to), stone);
      add(slice([[4, foot], [down, foot], [14, top], [4, top]], from, to), grass);
    }
    add(box(END * 2, 0.5, 9, 0, top + 0.25, 5), road);
    for (const z of [0.2, 9.8]) add(box(END * 2, 1.1, 0.35, 0, top + 0.8, z), concrete);

    // Spillways: radial gates on a curved crest at 185.9 m, over sluices with their sill at 155.4 m, down to a ski-jump lip.
    const crest = 185.928 - DATUM;
    const ogee: [number, number][] = [[0, foot], [0, crest - 3], [2, crest - 0.8], [5, crest], [9, crest - 0.9], [14, crest - 5], [19, crest - 12],
      [35, 7], [40, 3.8], [45, 3.4], [51, 5.6], [51, foot]];
    const pier = slice([[-5, 14], [-5, top], [11, top], [11, top - 4], [30, 16], [24, 14]], 0, BAY - 15.54).translate((15.54 - BAY) / 2, 0, 0);
    const gate = new THREE.CylinderGeometry(9, 9, 15.54, 12, 1, true, Math.PI - 0.36, 0.72).rotateZ(Math.PI / 2).translate(0, 0, 12.4);
    const gateSteel = steel.clone();
    gateSteel.side = THREE.DoubleSide;
    const sluice = box(3.658, 6.2, 5, 0, 0, 0);
    const at = (count: number, from: number, every: number, y: number, z: number) => Array.from({ length: count }, (_, i) => new THREE.Vector3(from + i * every, y, z));
    const piers: THREE.Vector3[] = [], gates: THREE.Vector3[] = [], sluices: THREE.Vector3[] = [];
    for (const { from, gates: bays, sluices: holes } of SPILLWAYS) {
      const long = bays * BAY;
      add(slice(ogee, from, from + long), concrete);
      piers.push(...at(bays + 1, from, BAY, 0, 0));
      gates.push(...at(bays, from + BAY / 2, BAY, (crest + full - DATUM) / 2, 0));
      sluices.push(...at(holes, from + long / holes / 2, long / holes, 155.448 + 3.1 - DATUM, 33));
    }
    repeat(pier, concrete, piers);
    repeat(gate, gateSteel, gates);
    repeat(sluice, dark, sluices);
    // Walls where earth meets concrete.
    const wing: [number, number][] = [[up + 40, foot], [down + 4, foot], [15, top + 1], [-5, top + 1]];
    for (const x of [left.from, leftEnd, rightEnd]) add(slice(wing, x - 3, x + 3), concrete);

    // Power dam and powerhouse on the right bank.
    add(slice([[0, foot], [44, foot], [44, 2], [10, top - 6], [10, top], [0, top]], POWER.from, POWER.to), concrete);
    const middle = (POWER.from + POWER.to) / 2;
    add(box(210, 26, 26, middle, 13, 58), concrete);
    add(box(214, 1.6, 30, middle, 26.6, 58), steel);
    repeat(box(12, 9, 0.6, 0, 0, 0), dark, at(8, middle - 91, 26, 15, 71));
    repeat(new THREE.CylinderGeometry(2.6, 2.6, 36, 12).rotateX(Math.PI / 2 - 0.86).translate(0, 22, 32), steel, at(7, middle - 78, 26, 0, 0));

    // Viewing towers at both ends.
    for (const [x, u] of [[END + 90, -30], [-END - 90, -30]]) {
      const y = siteLand(u, x) - DATUM;
      add(new THREE.CylinderGeometry(3, 4.6, 34, 16).translate(x, y + 16, -u), concrete);
      add(new THREE.CylinderGeometry(6.5, 5, 4, 16).translate(x, y + 34, -u), concrete);
      add(new THREE.ConeGeometry(5, 5, 16).translate(x, y + 38.5, -u), steel);
    }
    return group;
  }

  private makeTrees(count: number) {
    const crown = new THREE.ConeGeometry(0.3, 0.82, 7, 1, true).translate(0, 0.59, 0);
    const material = new THREE.MeshStandardMaterial({ roughness: 1 });
    const trees = new THREE.InstancedMesh(crown, material, count);
    const random = seeded(23), dummy = new THREE.Object3D(), color = new THREE.Color();
    let placed = 0;
    for (let tries = 0; placed < count && tries < count * 30; tries++) {
      const x = (random() - 0.5) * 6400, u = random() * 4200 - 2400;
      const y = siteLand(u, x);
      const woods = noise(x * 0.0045 + 3, -u * 0.0045 + 3);
      if (lakeAt(u, x) > 0.2 || y < RIVER + 3 || (Math.abs(u) < 170 && Math.abs(x) < END + 130) || woods < 0.35 + random() * 0.4) continue;
      const size = 9 + random() * 11;
      dummy.position.set(x, y - DATUM - 1, -u);
      dummy.rotation.y = random() * 6;
      dummy.scale.set(size * (0.8 + random() * 0.4), size, size * (0.8 + random() * 0.4));
      dummy.updateMatrix();
      trees.setMatrixAt(placed, dummy.matrix);
      trees.setColorAt(placed++, color.setHSL(0.27 + random() * 0.07, 0.42, 0.13 + random() * 0.09));
    }
    trees.count = placed;
    trees.name = 'Trees';
    return trees;
  }

  /** The launch pad, so both stages show the same place. */
  private makePad() {
    const { slab, truss } = PAD;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(slab.width, 3, slab.depth).translate(slab.x, slab.height - 1.5, 0), new THREE.MeshStandardMaterial({ color: 0xdcdcd6, roughness: 0.92 }));
    pad.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, truss.height, 0.3).translate(truss.x, slab.height + truss.height / 2, 0), new THREE.MeshStandardMaterial({ color: 0xd5d8da, roughness: 0.42, metalness: 0.55 })));
    pad.name = 'Launch pad';
    pad.position.copy(padPlace());
    return pad;
  }

  private makeSatellite() {
    const { diameter: d, height: h } = canSatSize(BASELINE.components.payload.mass);
    const solar = new THREE.MeshStandardMaterial({ color: 0x1d3a78, roughness: 0.3, metalness: 0.3 });
    const collar = new THREE.MeshStandardMaterial({ color: 0xff6a13, roughness: 0.6 });
    const metal = new THREE.MeshStandardMaterial({ color: 0xd8dcdc, roughness: 0.35, metalness: 0.6 });
    this.satellite.add(
      new THREE.Mesh(new THREE.CylinderGeometry(d / 2, d / 2, h, 32).translate(0, 0.05, 0), solar),
      new THREE.Mesh(new THREE.CylinderGeometry(d / 2 + 0.0025, d / 2 + 0.0025, 0.01, 32).translate(0, 0.05 + h / 2, 0), metal),
      new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.045, 12, 28).rotateX(Math.PI / 2), collar),
      new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.22, 6).translate(0.028, 0.05 + h / 2 + 0.11, 0.028), metal),
    );
    this.satellite.name = 'CanSat';
    this.satellite.visible = false;
  }

  /** Sonar: a cone from the water to the bed, with pulses running down it. */
  private makeBeam() {
    const geometry = new THREE.ConeGeometry(0.16, 1, 40, 1, true).translate(0, -0.5, 0);
    const material = new THREE.ShaderMaterial({
      uniforms: { time: this.uniforms.time }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: 'varying float down; void main() { down = -position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying float down; uniform float time;
        void main() {
          float ring = smoothstep(0.86, 1.0, 1.0 - abs(fract(down * 3.0 - time * 1.4) - 0.5) * 2.0 + 0.0);
          gl_FragColor = vec4(vec3(0.35, 0.95, 1.0), 0.13 + 0.5 * ring);
        }`,
    });
    const mesh = new THREE.Mesh(geometry, material);
    // Drawn over the water, or the surface would hide it.
    mesh.renderOrder = 3;
    material.depthTest = false;
    mesh.visible = false;
    mesh.name = 'Sonar';
    return mesh;
  }

  private dots(points: THREE.Vector3[]) {
    return new THREE.BufferGeometry().setFromPoints(points);
  }

  private moveSatellite(run: MissionRun, still: boolean) {
    const { satellite, chute, beam } = this;
    const { x, u } = run.position;
    const flying = run.phase === 'descending';
    const shown = !!run.descent && !this.state!.data;
    const level = this.dam.surveyLevel - DATUM;
    satellite.visible = shown;
    satellite.position.set(x, level + run.altitude, -u);
    const wave = still ? 0 : 1;
    if (flying || run.phase === 'ready') {
      satellite.rotation.set(Math.sin(this.time * 1.3) * 0.08 * wave, this.time * 0.3, Math.cos(this.time * 1.1) * 0.08 * wave);
    } else {
      satellite.position.y += 0.03 * Math.sin(this.time * 2.1) * wave;
      satellite.rotation.set(Math.sin(this.time * 1.9) * 0.1 * wave, 0.4, Math.cos(this.time * 1.6) * 0.1 * wave);
    }
    chute.open(1);
    chute.group.visible = shown;
    chute.group.quaternion.identity();
    chute.group.position.copy(satellite.position).addScaledVector(UP, 0.12);
    if (!flying && run.phase !== 'ready') {
      // The canopy settles on the water and trails behind.
      const down = run.phase === 'drifting' ? Math.min(1, run.clock / (30 * 1.6)) : 1;
      chute.group.position.lerp(new THREE.Vector3(x - 0.75, level + 0.01, -u + 0.35), down);
      chute.collapse(down, new THREE.Quaternion());
    }
    beam.visible = shown && run.phase === 'drifting';
    if (beam.visible) {
      const depth = run.readings[Math.max(0, run.taken - 1)].depth;
      beam.position.set(x, level, -u);
      beam.scale.setScalar(depth);
    }
    this.track.visible = shown && run.taken > 0;
    this.track.geometry.setDrawRange(0, run.taken);
    this.others.visible = run.phase === 'combining';
    this.others.geometry.setDrawRange(0, Math.floor(this.others.geometry.getAttribute('position').count * run.combined));
  }

  private place(goal: NonNullable<DamScene['goal']>, run: MissionRun, aspect: number) {
    const { position, target } = goal;
    const narrow = Math.max(1, 1.25 / aspect);
    if (this.camera === 'cansat') {
      const near = run.phase === 'descending' || run.phase === 'ready';
      target.copy(this.satellite.position).y += near ? 0.45 : -5;
      position.set(near ? 1.9 : 13, near ? 0.75 : 17, near ? 3 : 21).multiplyScalar(near ? Math.min(narrow, 1.3) : narrow * 0.95).add(target);
    } else if (this.camera === 'dam') {
      if (this.state!.data) {
        target.copy(this.onMap(0, 7000, 170));
        position.set(-330, 640, 900).multiplyScalar(Math.min(1.9, narrow)).add(target);
      } else {
        target.set(SPILLWAYS[0].from + 130, 20, -20);
        position.set(-330, 105, 420).multiplyScalar(Math.min(1.9, narrow)).add(target);
      }
    } else {
      // The whole reservoir, looking upstream from above the dam.
      target.copy(this.onMap(MAP.x, 15500, 150));
      position.set(0, 2550, 1500).multiplyScalar(Math.max(1, 1.15 / aspect));
      position.add(target);
    }
  }

  private film(viewer: Viewer, run: MissionRun, dt: number) {
    const { camera } = viewer;
    const { goal } = this;
    camera.fov = 42;
    if (goal) {
      this.place(goal, run, camera.aspect);
      // A new screen shape needs new framing at once.
      const jump = goal.jump || viewer.stillness.matches || (this.aspect !== 0 && this.aspect !== camera.aspect);
      this.aspect = camera.aspect;
      const k = jump ? 1 : 1 - Math.exp(-dt * 3.2);
      goal.jump = false;
      const target = viewer.target.clone().lerp(goal.target, k);
      camera.position.lerp(goal.position, k);
      if (this.camera === 'cansat' && run.phase === 'descending') {
        // Fall together, or easing would trail behind.
        const off = camera.position.clone().sub(target);
        target.y = goal.target.y;
        camera.position.copy(off.add(target));
      }
      viewer.aim(target);
      camera.up.copy(UP);
      camera.lookAt(target);
    } else if (this.camera === 'cansat') {
      viewer.steer(0);
      viewer.orbit(this.satellite.position, dt);
    } else {
      const t = viewer.target;
      t.set(THREE.MathUtils.clamp(t.x, -2400, 2400), THREE.MathUtils.clamp(t.y, 0, 200), THREE.MathUtils.clamp(t.z, -2400, 900));
      viewer.steer(dt, this.state!.data ? 1.08 : undefined); // maps are read from above
    }
    const p = camera.position;
    const u = -p.z;
    const { data } = this.state!;
    const land = data ? mapLand(this.dam, u * MAP.across, p.x * MAP.across + MAP.x) + 60 : siteLand(u, p.x) - DATUM + 1.5;
    const wet = data ? this.water.visible : lakeAt(u, p.x) > 0.47;
    const water = !wet ? -Infinity : data ? this.water.position.y + 60 : this.dam.surveyLevel - DATUM + 0.35;
    p.y = Math.max(p.y, land, water);
    camera.near = THREE.MathUtils.clamp(p.distanceTo(viewer.target) * 0.05, 0.1, 6);
    camera.far = 30000;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}

/** Even steps from one end to the other, then ever larger ones out to the horizon. */
function axis(from: number, to: number, step: number, outer: number) {
  const inner: number[] = [];
  for (let v = from; v <= to + 1e-6; v += step) inner.push(v);
  let far = 0;
  const beyond = Array.from({ length: outer }, (_, i) => (far += step * (1.42 ** ((i * 14) / outer) * 1.4 + i)));
  return [...beyond.map((s) => from - s).reverse(), ...inner, ...beyond.map((s) => to + s)];
}
/** A matt surface in two colours, in patches of about 1 / `scale` metres. */
function mottled(a: number, b: number, scale: number) {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  const uniforms = { ca: { value: new THREE.Color(a) }, cb: { value: new THREE.Color(b) }, scale: { value: scale } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSpot;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSpot;
        uniform vec3 ca, cb;
        uniform float scale;
        float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float sNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(sHash(i), sHash(i + vec2(1, 0)), f.x), mix(sHash(i + vec2(0, 1)), sHash(i + vec2(1, 1)), f.x), f.y);
        }`)
      .replace('#include <map_fragment>', `
        vec2 spot = vSpot.xz * scale;
        diffuseColor.rgb = mix(ca, cb, sNoise(spot) * 0.55 + sNoise(spot * 0.23) * 0.45) * (0.88 + 0.24 * sNoise(spot * 6.0));`);
  };
  return material;
}
/** Centre of the grid cell that starts here. */
const cellAt = (edge: number) => edge + GRID.cell / 2;

/** Height above sea level around the dam. The 500 m grid is too coarse at the dam itself, so its two sides are joined straight. */
function siteLand(u: number, x: number) {
  const wide = 1 - THREE.MathUtils.smoothstep(Math.abs(x), END, END + 250);
  let land = originalBedAt(u, x);
  if (wide > 0 && u > -750 && u < 250) {
    const t = (u + 750) / 1000;
    land += (originalBedAt(-750, x) * (1 - t) + originalBedAt(250, x) * t - land) * wide;
  }
  const lake = lakeAt(u, x);
  if (u < 0 || lake < 0.5) land += (noise(x * 0.006 + 5, u * 0.006 + 9) * 9 + noise(x * 0.03, u * 0.03) * 2 - 3) * (1 - lake) * THREE.MathUtils.smoothstep(land, RIVER, RIVER + 6);
  // Channels that carry the water from the spillways and the powerhouse to the river.
  if (u < 40) {
    for (const [from, to] of [[SPILLWAYS[0].from, SPILLWAYS[0].from + SPILLWAYS[0].gates * BAY], [POWER.from, SPILLWAYS[1].from + SPILLWAYS[1].gates * BAY]]) {
      const outside = Math.max(0, from - x, x - to);
      land = Math.min(land, 150 + outside * 0.4 + Math.max(0, -u - 900) * 0.03);
    }
  }
  return land;
}

/** The launch pad on the dam site. */
function padPlace() {
  const { u, x } = LAUNCH_SITE;
  return new THREE.Vector3(x, siteLand(u, x) - DATUM, -u);
}

/** Height on the map. Hills are flattened, or they would hide the reservoir. */
function mapLand(dam: DamConfig, u: number, x: number) {
  const land = originalBedAt(u, x), rim = dam.top + 1;
  return (Math.min(land, rim) - MAP.base) * MAP.up + 70 * (1 - Math.exp(-Math.max(0, land - rim) / 110));
}

/** The colour as typed, without conversion, for writing straight to the screen. */
function rawColor(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return new THREE.Vector3(n >> 16, (n >> 8) & 255, n & 255).divideScalar(255);
}
