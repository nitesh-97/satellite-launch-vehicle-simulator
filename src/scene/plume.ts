import * as THREE from 'three';

const NOISE = /* glsl */`
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }`;

/** Rocket exhaust from the origin toward +X. */
export class Flame {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private power = 0;
  /** Follows thrust; 1 is the standard motor. */
  scale = 1;

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 2, 24, 1).translate(0.5, 0, 0),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { time: { value: 0 }, power: { value: 0 }, size: { value: new THREE.Vector2(1, 0.1) } },
        // A strip along the exhaust that always turns its face to the camera.
        vertexShader: /* glsl */`
          uniform vec2 size;
          varying vec2 at;
          void main() {
            at = position.xy;
            vec4 p = modelViewMatrix * vec4(position.x * size.x, 0.0, 0.0, 1.0);
            vec3 axis = normalize((modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
            p.xyz += normalize(cross(axis, p.xyz)) * position.y * size.y;
            gl_Position = projectionMatrix * p;
          }`,
        fragmentShader: /* glsl */`
          uniform float time, power;
          varying vec2 at;
          ${NOISE}
          void main() {
            float x = at.x, y = abs(at.y);
            float ragged = noise(vec2(x * 7.0 - time * 26.0, at.y * 2.5 + 9.0)) * 0.6
                         + noise(vec2(x * 17.0 - time * 44.0, at.y * 6.0)) * 0.4;
            float width = (0.3 + 0.7 * smoothstep(0.0, 0.35, x)) * (1.0 - x * x) * (0.72 + 0.5 * ragged);
            float body = smoothstep(width, width * 0.35, y) * smoothstep(1.0, 0.55, x + (1.0 - ragged) * 0.35);
            float core = smoothstep(width * 0.55, 0.0, y) * smoothstep(0.75, 0.0, x);
            vec3 color = mix(vec3(1.0, 0.27, 0.04), vec3(1.0, 0.62, 0.16), body) * body * 1.5 + vec3(1.0, 0.85, 0.55) * core * 2.2;
            gl_FragColor = vec4(color * power, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }));
    this.mesh.name = 'Flame';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  get burning() { return this.power > 0; }

  /** Newtons. */
  setThrust(thrust: number) {
    this.power = Math.min(1, thrust / 150);
    this.scale = Math.min(1.5, Math.sqrt(thrust / 1700));
  }

  /** `still` holds the flame steady. */
  update(dt: number, still: boolean) {
    const { uniforms } = this.mesh.material;
    if (!still) uniforms.time.value = (uniforms.time.value + dt) % 50;
    uniforms.power.value = this.power;
    uniforms.size.value.set(0.95 * this.scale, 0.12 * this.scale);
    this.mesh.visible = this.burning;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export interface SmokeOptions {
  puffs: number;
  /** Seconds before a puff has faded. */
  life: number;
  /** Width of a puff when new and when gone, metres. */
  from: number;
  to: number;
  /** Opacity, 0 to 1. */
  density: number;
}

/** Drifting puffs. The oldest are reused first. */
export class Smoke {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly speed: Float32Array;
  private readonly age: Float32Array;
  private readonly position: THREE.BufferAttribute;
  private next = 0;

  constructor(private readonly options: SmokeOptions) {
    const { puffs, from, to, density } = options;
    this.speed = new Float32Array(puffs * 3);
    this.age = new Float32Array(puffs).fill(1);
    this.position = new THREE.BufferAttribute(new Float32Array(puffs * 3), 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('age', new THREE.BufferAttribute(this.age, 1));
    geometry.setAttribute('seed', new THREE.BufferAttribute(Float32Array.from({ length: puffs }, Math.random), 1));
    this.points = new THREE.Points(geometry, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { height: { value: 800 }, sizes: { value: new THREE.Vector2(from, to) }, density: { value: density }, appear: { value: 0.12 / options.life } },
      vertexShader: /* glsl */`
        attribute float age, seed;
        uniform float height;
        uniform vec2 sizes;
        varying float vAge, vSeed;
        void main() {
          vAge = age; vSeed = seed;
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          gl_Position = age < 1.0 ? projectionMatrix * p : vec4(2.0, 2.0, 2.0, 1.0);
          float size = mix(sizes.x, sizes.y, sqrt(age)) * (0.75 + 0.5 * seed);
          gl_PointSize = min(size * height * projectionMatrix[1][1] * 0.5 / -p.z, 700.0);
        }`,
      fragmentShader: /* glsl */`
        varying float vAge, vSeed;
        uniform float density, appear;
        ${NOISE}
        void main() {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float cloud = noise(q * 2.2 + vSeed * 40.0) * 0.65 + noise(q * 5.0 + vSeed * 90.0) * 0.35;
          float a = smoothstep(1.0, 0.15, length(q) + (cloud - 0.5) * 0.7);
          a *= smoothstep(0.0, appear, vAge) * pow(1.0 - vAge, 1.3) * density;
          if (a < 0.004) discard;
          float light = 0.62 + 0.3 * cloud - 0.16 * q.y; // lit from above
          gl_FragColor = vec4(vec3(light) * vec3(1.0, 0.985, 0.96), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.points.name = 'Smoke';
    this.points.frustumCulled = false;
    this.points.renderOrder = 1;
    this.points.visible = false;
  }

  /** Position in metres, speed in m/s. */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    const i = this.next;
    this.next = (i + 1) % this.options.puffs;
    this.position.setXYZ(i, x, y, z);
    this.speed.set([vx, vy, vz], i * 3);
    this.age[i] = 0;
  }

  clear() {
    this.age.fill(1);
    this.points.visible = false;
  }

  /** `height` is the drawing height in pixels. */
  update(dt: number, height: number) {
    this.points.material.uniforms.height.value = height;
    const { age, speed: v, position: p } = this;
    const drag = Math.exp(-dt * 1.9);
    let alive = false;
    for (let i = 0; i < this.options.puffs; i++) {
      if (age[i] >= 1) continue;
      alive = true;
      age[i] = Math.min(1, age[i] + dt / this.options.life);
      v[i * 3] *= drag;
      v[i * 3 + 1] = v[i * 3 + 1] * drag + dt * 0.55; // warm smoke rises
      v[i * 3 + 2] *= drag;
      p.setXYZ(i, p.getX(i) + v[i * 3] * dt, p.getY(i) + v[i * 3 + 1] * dt, p.getZ(i) + v[i * 3 + 2] * dt);
    }
    this.points.visible = alive;
    if (!alive) return;
    p.needsUpdate = true;
    this.points.geometry.getAttribute('age').needsUpdate = true;
  }

  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}

/** A number spread evenly around 0. */
export const spread = (size: number) => (Math.random() - 0.5) * 2 * size;

/** Flame and smoke for the test stand, blowing toward +X. */
export class Plume {
  readonly group = new THREE.Group();
  private readonly flame = new Flame();
  private readonly smoke: Smoke;
  private owed = 0;

  constructor(private readonly puffs: number) {
    this.group.name = 'Plume';
    this.smoke = new Smoke({ puffs, life: 3.4, from: 0.14, to: 1.35, density: 0.8 });
    this.group.add(this.flame.mesh, this.smoke.points);
  }

  /** Thrust in newtons. Zero stops the flame, and the smoke drifts away. */
  setThrust(thrust: number) { this.flame.setThrust(thrust); }

  /** One release of smoke without a flame. */
  puff() {
    for (let i = 0; i < this.puffs * 0.4; i++) this.emit(0, 1.1);
  }

  clear() {
    this.owed = 0;
    this.flame.setThrust(0);
    this.smoke.clear();
  }

  update(dt: number, height: number, still: boolean) {
    this.flame.update(dt, still);
    if (this.flame.burning) {
      this.owed += dt * this.puffs * 0.42;
      for (; this.owed >= 1; this.owed--) this.emit((0.35 + Math.random() * 0.4) * this.flame.scale, 4.2);
    }
    this.smoke.update(dt, height);
  }

  dispose() {
    this.flame.dispose();
    this.smoke.dispose();
  }

  private emit(x: number, push: number) {
    this.smoke.emit(x + Math.random() * 0.1, spread(0.03), spread(0.03), push * (0.6 + Math.random() * 0.6), spread(0.35), spread(0.35));
  }
}
