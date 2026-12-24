import * as THREE from 'three';
import { LAUNCH_SITE } from '../config/site';
import { LAKE, dirtAt, heightAt, noise } from './ground';

export interface EnvironmentQuality {
  rings: number;
  segments: number;
  grass: number;
  shadowMap: number;
}

export const SUN = new THREE.Vector3(5, 8, 4.5).normalize();
export const HORIZON = 0xc9dfee;
const RADIUS = 420;

/** Terrain, grass, sky and sun. */
export class Environment {
  readonly group = new THREE.Group();
  private readonly time = { value: 0 };
  private readonly sun = new THREE.DirectionalLight(0xfff3de, 3.1);
  private readonly disposables: { dispose(): void }[] = [];

  constructor(quality: EnvironmentQuality) {
    this.group.name = 'Environment';
    this.sun.position.copy(SUN).multiplyScalar(14);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(quality.shadowMap);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.01;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -4.5;
    cam.right = cam.top = 4.5;
    cam.near = 1;
    cam.far = 30;
    this.group.add(this.sun, this.sun.target);
    this.addTerrain(quality);
    this.addLake();
    this.addGrass(quality.grass);
  }

  /** Bakes the sky once, then uses it for both the background and reflections. */
  applySky(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    const target = bakeSky(renderer);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromEquirectangular(target.texture);
    pmrem.dispose();
    scene.background = target.texture;
    scene.environment = env.texture;
    scene.environmentIntensity = 0.75;
    scene.fog = new THREE.Fog(HORIZON, 90, 460);
    this.disposables.push(target, env);
  }

  setGroundTextures(color: THREE.Texture, normal: THREE.Texture) {
    for (const t of [color, normal]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      this.disposables.push(t);
    }
    color.colorSpace = THREE.SRGBColorSpace;
    this.terrain.map = color;
    this.terrain.normalMap = normal;
    this.terrain.needsUpdate = true;
  }

  /** Thins the grass on slow devices. Tufts are placed in random order, so gaps stay even. */
  thinGrass(keep: number) {
    const grass = this.group.getObjectByName('Grass') as THREE.InstancedMesh;
    grass.count = Math.floor(grass.count * keep);
  }

  update(seconds: number) {
    this.time.value = seconds;
  }

  dispose() {
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.group.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
    this.sun.shadow.map?.dispose();
    this.disposables.forEach((d) => d.dispose());
  }

  /** Points the sun's shadows at a place other than the pad. */
  focusShadow(point: THREE.Vector3) {
    this.sun.target.position.copy(point);
    this.sun.position.copy(SUN).multiplyScalar(14).add(point);
  }

  /** Thins the haze with height, and shows the country beyond the launch site. */
  setHeight(scene: THREE.Scene, height: number) {
    const fog = scene.fog as THREE.Fog;
    const up = Math.max(0, height - 2);
    fog.near = 90 + up * 5;
    fog.far = 460 + up * 24;
    this.country ??= this.addCountry();
    this.country.visible = up > 1;
  }

  private country: THREE.Mesh | null = null;

  /** Fields and woods out to the horizon. Seen only from the air. */
  private addCountry() {
    const material = new THREE.MeshStandardMaterial({ roughness: 1 });
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position.xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec2 vGround;
          float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float gNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x),
                       mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y);
          }`)
        .replace('#include <map_fragment>', `
          vec2 g = vGround;
          if (g.y > ${LAUNCH_SITE.shore.toFixed(1)} + (gNoise(g * 0.006) - 0.5) * 90.0) discard; // the reservoir
          vec3 turf = mix(vec3(0.085, 0.19, 0.03), vec3(0.21, 0.30, 0.065), gNoise(g * 0.012) * 0.6 + gNoise(g * 0.05) * 0.4);
          // Fields: skewed rectangles, each with its own colour, divided by hedges.
          vec2 f = vec2(g.x * 0.94 + g.y * 0.34, g.y * 0.94 - g.x * 0.34) / vec2(230.0, 150.0);
          f += (vec2(gNoise(g * 0.0022), gNoise(g * 0.0022 + 40.0)) - 0.5) * 1.3;
          float pick = gHash(floor(f));
          vec3 field = pick < 0.4 ? vec3(0.13, 0.24, 0.045) : pick < 0.65 ? vec3(0.27, 0.29, 0.09)
                     : pick < 0.85 ? vec3(0.40, 0.33, 0.13) : vec3(0.24, 0.17, 0.09);
          field *= 0.88 + 0.24 * gNoise(g * 0.03);
          vec2 e = min(fract(f), 1.0 - fract(f)) * vec2(230.0, 150.0);
          field = mix(vec3(0.05, 0.11, 0.025), field, smoothstep(2.0, 6.0, min(e.x, e.y)));
          float woods = smoothstep(0.56, 0.62, gNoise(g * 0.0036 + 7.0) * 0.75 + gNoise(g * 0.017) * 0.25);
          field = mix(field, vec3(0.04, 0.095, 0.025) * (0.7 + 0.6 * gNoise(g * 0.09)), woods);
          diffuseColor.rgb = mix(turf, field, smoothstep(430.0, 640.0, length(g) + gNoise(g * 0.02) * 90.0));`);
    };
    // Starts just inside the terrain's rim, so no gap shows.
    const mesh = new THREE.Mesh(new THREE.RingGeometry(RADIUS * 0.96, 40000, 96, 12).rotateX(-Math.PI / 2), material);
    mesh.name = 'Country';
    drawUnder(mesh, -1);
    this.disposables.push(material);
    this.group.add(mesh);
    return mesh;
  }

  private terrain!: THREE.MeshStandardMaterial;

  /** Hirakud Reservoir, from the shore to the horizon. */
  private addLake() {
    const material = new THREE.MeshStandardMaterial({ color: 0x2b6f86, roughness: 0.22, metalness: 0.05 });
    this.disposables.push(material);
    const from = LAUNCH_SITE.shore - 60;
    const lake = new THREE.Mesh(new THREE.PlaneGeometry(80000, 40000, 40, 40).rotateX(-Math.PI / 2).translate(0, LAKE, 20000 + from), material);
    lake.name = 'Reservoir';
    drawUnder(lake, -2);
    this.group.add(lake);
  }

  private addTerrain({ rings, segments }: EnvironmentQuality) {
    // Rings that widen with distance: fine detail by the pad, few triangles far away.
    const position: number[] = [], uv: number[] = [], dirt: number[] = [], index: number[] = [];
    for (let i = 0; i <= rings; i++) {
      const t = i / rings;
      const r = RADIUS * (0.035 * t + 0.965 * t ** 3.4);
      for (let j = 0; j <= segments; j++) {
        const a = (j / segments) * Math.PI * 2;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        position.push(x, heightAt(x, z), z);
        uv.push(x / 2.4, -z / 2.4);
        dirt.push(dirtAt(x, z));
        if (i < rings && j < segments) {
          const p = i * (segments + 1) + j, q = p + segments + 1;
          if (i > 0) index.push(p, p + 1, q);
          index.push(p + 1, q + 1, q);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setAttribute('dirt', new THREE.Float32BufferAttribute(dirt, 1));
    geometry.setIndex(index);
    geometry.computeVertexNormals();

    this.terrain = new THREE.MeshStandardMaterial({ roughness: 1, normalScale: new THREE.Vector2(0.8, 0.8) });
    this.terrain.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float dirt;\nvarying float vHeight;\nvarying float vDirt;\nvarying vec2 vGround;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDirt = dirt;\nvGround = position.xz;\nvHeight = position.y;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying float vHeight;
          varying float vDirt;
          varying vec2 vGround;
          float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float gNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x),
                       mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y);
          }`)
        .replace('#include <map_fragment>', `
          if (vHeight < ${LAKE.toFixed(2)}) discard; // under the water
          vec3 soil = vec3(0.30, 0.19, 0.11);
          #ifdef USE_MAP
            // Two scales hide the texture's repetition.
            vec3 a = texture2D(map, vMapUv).rgb;
            vec3 b = texture2D(map, vMapUv * 0.23 + 0.37).rgb;
            soil = mix(a, b, 0.4) * vec3(1.65, 1.15, 0.85);
          #endif
          float broad = gNoise(vGround * 0.05);
          float fine = gNoise(vGround * 1.7);
          vec3 turf = mix(vec3(0.085, 0.19, 0.03), vec3(0.21, 0.30, 0.065), broad * 0.7 + fine * 0.3);
          float edge = smoothstep(0.25, 0.75, vDirt + (gNoise(vGround * 5.0) - 0.5) * 0.45);
          diffuseColor.rgb = mix(turf, soil, edge);`);
    };
    this.disposables.push(this.terrain);
    const mesh = new THREE.Mesh(geometry, this.terrain);
    mesh.name = 'Terrain';
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private addGrass(count: number) {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.time = this.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float time;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec2 root = instanceMatrix[3].xz;
          float sway = sin(time * 1.6 + root.x * 0.35 + root.y * 0.22) + 0.4 * sin(time * 3.7 + root.x * 1.3);
          transformed.x += sway * 0.07 * position.y * position.y;`);
      // Light both sides of a blade alike; flipped normals would turn half of them black.
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
    };
    this.disposables.push(material);

    const random = seeded(11);
    const tufts = new THREE.InstancedMesh(tuftGeometry(random), material, count);
    const flowers = new THREE.InstancedMesh(flowerGeometry(), material, Math.round(count / 25));
    tufts.name = 'Grass';
    flowers.name = 'Flowers';
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (const mesh of [tufts, flowers]) {
      const wanted = mesh.count;
      let i = 0;
      for (let tries = 0; i < wanted && tries < wanted * 20; tries++) {
        const a = random() * Math.PI * 2;
        const r = 3.2 + 62 * random() ** 1.7;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        // Grass keeps off the dirt and grows in patches.
        if (dirtAt(x, z) > 0.18 + random() * 0.25 || noise(x * 0.3, z * 0.3) < random() * 0.45) continue;
        const far = 1 + r / 45; // wider and taller far away, where tufts are sparse
        const size = mesh === tufts ? (0.2 + random() * 0.24) * far : 0.32 + random() * 0.2;
        dummy.position.set(x, heightAt(x, z) - 0.02, z);
        dummy.rotation.y = random() * Math.PI * 2;
        dummy.scale.set(size * (mesh === tufts ? 1.1 : 1), size, size * (mesh === tufts ? 1.1 : 1));
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        if (mesh === tufts) {
          mesh.setColorAt(i, color.setHSL(0.215 + random() * 0.05, 0.45 + random() * 0.15, 0.5 + random() * 0.2));
        }
        i++;
      }
      mesh.count = i;
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }
}

/**
 * Draws a flat surface before the terrain, which then always covers it. From high up, the depth buffer is too
 * coarse to tell the two apart, and they would flicker along the shore.
 */
function drawUnder(mesh: THREE.Mesh, order: number) {
  mesh.renderOrder = order;
  (mesh.material as THREE.Material).depthWrite = false;
}

/** Repeatable random numbers from 0 to 1. */
export function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Five bent blades, one unit tall. Normals point up so the grass is lit like the ground. */
function tuftGeometry(random: () => number) {
  const position: number[] = [], color: number[] = [], normal: number[] = [];
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI * 2 + random();
    const base = random() * 0.35, lean = 0.15 + random() * 0.4;
    const h = 0.55 + random() * 0.45, w = 0.045 + random() * 0.025;
    const dx = Math.cos(a), dz = Math.sin(a);
    const at = (out: number, y: number, side: number) =>
      [dx * out - dz * side, y, dz * out + dx * side] as const;
    const A = at(base, 0, -w), B = at(base, 0, w);
    const mid = base + lean * 0.35;
    const C = at(mid, h * 0.6, -w * 0.7), D = at(mid, h * 0.6, w * 0.7);
    const T = at(base + lean, h, 0);
    for (const v of [A, B, C, C, B, D, C, D, T]) {
      position.push(...v);
      normal.push(0, 1, 0);
      const k = 0.42 + 0.58 * v[1];
      color.push(0.52 * k, 0.72 * k, 0.24 * k);
    }
  }
  return geometryFrom(position, normal, color);
}

/** A stem with a small yellow head. */
function flowerGeometry() {
  const position: number[] = [], color: number[] = [], normal: number[] = [];
  const tri = (vs: number[][], c: number[]) => vs.forEach((v) => {
    position.push(...v); normal.push(0, 1, 0); color.push(...c);
  });
  tri([[-0.012, 0, 0], [0.012, 0, 0], [0, 0.96, 0]], [0.2, 0.36, 0.08]);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2, b = a + 0.9;
    tri([[0, 0.95, 0], [Math.cos(a) * 0.16, 1.05, Math.sin(a) * 0.16], [Math.cos(b) * 0.16, 1.05, Math.sin(b) * 0.16]],
      [1, 0.72, 0.03]);
  }
  return geometryFrom(position, normal, color);
}

function geometryFrom(position: number[], normal: number[], color: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  return g;
}

/** Renders a blue sky with cumulus clouds to an equirectangular texture. */
function bakeSky(renderer: THREE.WebGLRenderer) {
  const target = new THREE.WebGLRenderTarget(2048, 1024, { type: THREE.HalfFloatType, depthBuffer: false });
  target.texture.mapping = THREE.EquirectangularReflectionMapping;
  target.texture.wrapS = THREE.RepeatWrapping;
  const material = new THREE.ShaderMaterial({
    uniforms: { sun: { value: SUN }, horizon: { value: new THREE.Color(HORIZON) } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform vec3 sun;
      uniform vec3 horizon;
      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float s = 0.0, a = 0.5;
        for (int i = 0; i < 6; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
        return s;
      }
      void main() {
        float lat = (vUv.y - 0.5) * PI, lon = (vUv.x - 0.5) * 2.0 * PI;
        vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
        float up = max(d.y, 0.0);
        vec3 col = mix(horizon, vec3(0.055, 0.20, 0.56), 1.0 - exp(-up * 4.2));
        // Clouds on a flat layer, softened so they do not streak at the horizon.
        vec2 p = d.xz / (up + 0.16) * 1.5;
        float n = fbm(p + 4.0);
        float cover = smoothstep(0.545, 0.66, n);
        float lit = clamp((n - fbm(p + 4.0 + sun.xz * 0.16)) * 3.2 + 0.72, 0.0, 1.0);
        vec3 cloud = mix(vec3(0.60, 0.68, 0.78), vec3(1.12), lit);
        col = mix(col, cloud, cover * smoothstep(0.02, 0.2, up) * 0.95);
        float s = max(dot(d, sun), 0.0);
        col += vec3(1.0, 0.85, 0.6) * (pow(s, 24.0) * 0.12 + pow(s, 1800.0) * 14.0);
        // Below the horizon: grass colour, for believable reflections.
        col = mix(col, vec3(0.13, 0.18, 0.06), smoothstep(0.0, -0.06, d.y));
        gl_FragColor = vec4(col, 1.0);
      }`.replaceAll('PI', '3.14159265'),
    depthTest: false,
    toneMapped: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  renderer.setRenderTarget(target);
  renderer.render(quad, new THREE.Camera());
  renderer.setRenderTarget(null);
  quad.geometry.dispose();
  material.dispose();
  return target;
}
