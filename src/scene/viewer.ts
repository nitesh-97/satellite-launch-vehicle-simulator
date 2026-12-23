import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { PAD, type VehicleConfig } from '../config/vehicle';
import { Environment, type EnvironmentQuality } from './environment';
import { dirtAt, heightAt } from './ground';
import { LaunchScene } from './launch';
import { LaunchPad } from './pad';
import { CUT_FACING } from './internals';
import { Rocket } from './rocket';
import { TEST_SITE, TestStand } from './testStand';

export type Quality = 'high' | 'low';
export type ViewName = 'site' | 'rocket' | 'fins' | 'cutaway' | 'balance' | 'assembly' | 'mount' | 'test';

/** Height of the buttons and notice along the bottom edge, px. */
const OVERLAY = 84;

const QUALITY: Record<Quality, EnvironmentQuality & { pixelRatio: number; puffs: number; trail: number }> = {
  high: { rings: 150, segments: 200, grass: 12900, shadowMap: 2048, pixelRatio: 2, puffs: 170, trail: 420 },
  low: { rings: 90, segments: 120, grass: 2650, shadowMap: 1024, pixelRatio: 1.5, puffs: 80, trail: 170 },
};

/** Lowest camera angle, from straight above. Slightly below level, to look up at the rocket. */
const LOWEST = Math.PI * 0.56;

const CUT_OPEN: ViewName[] = ['cutaway', 'assembly', 'mount'];

/** Camera position and target. Distances suit a landscape screen; portrait backs away. */
const VIEWS: Record<ViewName, { from: [number, number, number]; to: [number, number, number] }> = {
  site: { from: [3.4, 1.5, 4.3], to: [-0.25, 1.62, 0] },
  rocket: { from: [2.25, 1.55, 2.75], to: [-0.05, 1.28, 0] },
  fins: { from: [0.85, 0.85, 0.95], to: [0, 0.58, 0] },
  cutaway: { from: [CUT_FACING.x * 2.75, 1.5, CUT_FACING.z * 2.75], to: [0, 1.38, 0] },
  balance: { from: [0, 1.4, 3], to: [0, 1.36, 0] },
  assembly: { from: [1.9 + CUT_FACING.x * 3, 1.5, 0.2 + CUT_FACING.z * 3], to: [1.9, 1.44, 0.2] },
  mount: { from: [1 + CUT_FACING.x * 4.1, 1.75, 0.1 + CUT_FACING.z * 4.1], to: [1, 1.4, 0.1] },
  test: { from: [TEST_SITE.x + 0.1, 1.15, TEST_SITE.z + 2.35], to: [TEST_SITE.x + 0.32, 0.74, TEST_SITE.z] },
};

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(42, 1, 0.05, 900);
  readonly rocket: Rocket;
  readonly testStand: TestStand;
  readonly launch: LaunchScene;
  private readonly controls: OrbitControls;
  private readonly environment: Environment;
  private readonly pad = new LaunchPad();
  private readonly timer = new THREE.Timer();
  private readonly resizeObserver: ResizeObserver;
  private readonly visibility: IntersectionObserver;
  readonly stillness = window.matchMedia('(prefers-reduced-motion: reduce)');
  private move: { from: THREE.Vector3; to: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; t: number } | null = null;
  /** The preset being shown, or null once the visitor moves the camera. */
  private view: ViewName | null = 'site';
  /** Called after each camera update, before drawing. */
  onFrame: ((dt: number) => void) | null = null;
  /** Called when the simulator scrolls into or out of sight. */
  onVisible: ((visible: boolean) => void) | null = null;
  /** The browser took the 3D view away, for example after a graphics driver reset. */
  onLost: (() => void) | null = null;
  /** The visitor clicked the view, so the wheel zooms it instead of scrolling the page. */
  private engaged = false;
  /** Set while a flight steers the camera itself. Called when the visitor takes over. */
  private pilot: (() => void) | null = null;
  /** Drawn instead of the launch site. */
  private world: THREE.Scene | null = null;
  private disposed = false;
  /** Frame-rate watch. Starts after loading; negative time is a warm-up. */
  private pace: { time: number; frames: number; slow: number } | null = null;

  constructor(private readonly host: HTMLElement, config: VehicleConfig, quality: Quality) {
    const q = QUALITY[quality];
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.localClippingEnabled = true;
    const canvas = this.renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'img');
    host.append(canvas);

    this.environment = new Environment(q);
    this.environment.applySky(this.scene, this.renderer);
    this.rocket = new Rocket(config);
    this.rocket.group.position.y = PAD.aft;
    this.testStand = new TestStand(config, q.puffs);
    this.scene.add(this.environment.group, this.pad.group, this.rocket.group, this.testStand.group);
    this.launch = new LaunchScene(this.scene, this.rocket, config, q.trail);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.5;
    this.controls.maxDistance = 32;
    this.controls.maxPolarAngle = LOWEST;
    this.controls.zoomSpeed = 0.8;
    this.controls.addEventListener('start', this.onUserMove);
    canvas.addEventListener('keydown', this.onKey);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('pointerdown', this.engage);
    canvas.addEventListener('pointerleave', this.disengage);
    canvas.addEventListener('wheel', this.onWheel, { capture: true, passive: true });
    host.addEventListener('pointerenter', this.shareInput);
    document.addEventListener('fullscreenchange', this.shareInput);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.shareInput();
    // Stop rendering while scrolled out of view inside a longer page.
    this.visibility = new IntersectionObserver((entries) => {
      const visible = entries[entries.length - 1].isIntersecting;
      this.renderer.setAnimationLoop(visible ? this.frame : null);
      this.onVisible?.(visible);
    });
    this.visibility.observe(host);
  }

  /** Loads models and textures. Missing files fall back to simple shapes. */
  async load(base: string, onProgress: (fraction: number) => void): Promise<string[]> {
    const failed: string[] = [];
    let done = 0;
    const jobs = 5;
    const track = async <T>(name: string, job: Promise<T>): Promise<T | null> => {
      try {
        return await job;
      } catch (error) {
        console.warn(`KSLV: could not load ${name}`, error);
        failed.push(name);
        return null;
      } finally {
        onProgress(++done / jobs);
      }
    };
    const gltf = new GLTFLoader();
    const model = async (file: string) => {
      const { scene } = await gltf.loadAsync(`${base}models/${file}`);
      scene.updateMatrixWorld(true);
      const mesh = scene.getObjectByProperty('isMesh', true) as THREE.Mesh;
      return toFloat(mesh.geometry).applyMatrix4(mesh.matrixWorld);
    };
    const canopy = async () => {
      const { scene } = await gltf.loadAsync(`${base}models/parachute.glb`);
      scene.updateMatrixWorld(true);
      const part = (name: string) => {
        const mesh = scene.getObjectByName(name) as THREE.Mesh;
        return toFloat(mesh.geometry).applyMatrix4(mesh.matrixWorld);
      };
      return { canopy: part('Canopy'), lines: part('Lines') };
    };
    const textures = new THREE.TextureLoader();
    const [truss, chute, color, normal] = await Promise.all([
      track('truss', model('truss.glb')),
      track('parachute', canopy()),
      track('ground colour', textures.loadAsync(`${base}textures/ground_color.webp`)),
      track('ground detail', textures.loadAsync(`${base}textures/ground_normal.webp`)),
    ]);
    if (this.disposed) {
      truss?.dispose(); chute?.canopy.dispose(); chute?.lines.dispose(); color?.dispose(); normal?.dispose();
      return failed;
    }
    this.pad.addTruss(truss);
    if (chute) this.launch.setParachute(chute.canopy, chute.lines);
    if (color && normal) this.environment.setGroundTextures(color, normal);
    else { color?.dispose(); normal?.dispose(); }
    this.warmUp();
    this.pace = { time: -2, frames: 0, slow: 0 };
    return failed;
  }

  /** Draws everything once behind the loading screen, or the first cutaway and ignition would stall. */
  private warmUp() {
    const open = !!this.view && CUT_OPEN.includes(this.view);
    if (!this.pilot) this.environment.setHeight(this.scene, 0); // builds the distant country
    this.rocket.setCutaway(!open);
    this.renderer.render(this.scene, this.camera);
    // Three.js drops shaders nothing uses. Counting one more user keeps the other cutaway state ready.
    for (const program of this.renderer.info.programs ?? []) program.usedTimes++;
    this.rocket.setCutaway(open);
    const changed: [THREE.Object3D, boolean, boolean][] = [];
    this.scene.traverse((o) => {
      if (o instanceof THREE.Light) return; // a different number of lights means different shaders
      changed.push([o, o.visible, o.frustumCulled]);
      o.visible = true;
      o.frustumCulled = false;
    });
    this.renderer.render(this.scene, this.camera);
    for (const [o, visible, culled] of changed) Object.assign(o, { visible, frustumCulled: culled });
  }

  /** Prepares another scene's shaders in the background. */
  prepare(world: THREE.Scene) { this.renderer.compile(world, this.camera); }

  setView(name: ViewName) {
    this.view = name;
    this.rocket.setCutaway(CUT_OPEN.includes(name));
    const { position, target } = this.framing(name);
    if (this.stillness.matches) {
      this.move = null;
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      return;
    }
    this.move = {
      from: this.camera.position.clone(), to: position,
      fromT: this.controls.target.clone(), toT: target, t: 0,
    };
  }

  /** Shows the motor test site, which is a separate place from the launch pad. */
  setTestSite(on: boolean) {
    this.testStand.group.visible = on;
    this.pad.group.visible = this.rocket.group.visible = !on;
  }

  /** Hands the camera to a flight. `onTakeover` runs when the visitor drags, zooms or uses the keys. */
  beginFlight(onTakeover: () => void) {
    this.pilot = onTakeover;
    this.move = null;
    this.camera.far = 60000;
    this.controls.maxDistance = 60;
  }

  endFlight() {
    if (!this.pilot) return;
    this.pilot = null;
    Object.assign(this.camera, { fov: 42, near: 0.05, far: 900 });
    this.camera.up.set(0, 1, 0);
    this.camera.updateProjectionMatrix();
    this.controls.maxDistance = 32;
    this.environment.setHeight(this.scene, 0);
    this.environment.focusShadow(new THREE.Vector3());
  }

  /** Shows another scene, whose owner steers the camera. `onTakeover` runs when the visitor does. */
  enterWorld(world: THREE.Scene, onTakeover: () => void) {
    this.world = world;
    this.pilot = onTakeover;
    this.move = null;
    this.controls.maxDistance = 4500;
    this.controls.minDistance = 1;
  }

  leaveWorld() {
    if (!this.world) return;
    this.world = null;
    this.controls.minDistance = 0.5;
    this.controls.maxPolarAngle = LOWEST;
    this.endFlight();
  }

  get target() { return this.controls.target; }

  /** Lets the visitor's own camera movements through, down to an angle from straight above. */
  steer(dt: number, lowest = LOWEST) {
    this.controls.maxPolarAngle = lowest;
    this.controls.update(dt);
  }

  /** Free camera during a flight: orbits a point that moves. `within` first brings it that close. */
  orbit(point: THREE.Vector3, dt: number, within = Infinity) {
    const { target } = this.controls;
    this.camera.position.sub(target).clampLength(0, within).add(point);
    target.copy(point);
    this.controls.update(dt);
  }

  /** Point the free camera will start from. */
  aim(point: THREE.Vector3) {
    this.controls.target.copy(point);
  }

  /** Matches haze, distant ground and shadows to the flight. Call after placing the camera. */
  settle(subject: THREE.Vector3, shadow: THREE.Vector3) {
    const p = this.camera.position;
    p.y = Math.max(p.y, heightAt(p.x, p.z) + 0.2);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    // Clear air up to the rocket too, or it would fade out when seen from the ground.
    this.environment.setHeight(this.scene, Math.max(p.y, subject.y));
    this.environment.focusShadow(shadow);
  }

  get drawingHeight() { return this.renderer.domElement.height; }

  dispose() {
    this.disposed = true;
    clearTimeout(this.hintTimer);
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.visibility.disconnect();
    this.controls.dispose();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('keydown', this.onKey);
    canvas.removeEventListener('webglcontextlost', this.onContextLost); // the next lines lose it on purpose
    this.host.removeEventListener('pointerenter', this.shareInput);
    document.removeEventListener('fullscreenchange', this.shareInput);
    this.rocket.dispose();
    this.testStand.dispose();
    this.launch.dispose();
    this.pad.dispose();
    this.environment.dispose();
    this.renderer.dispose();
    if (!this.renderer.getContext().isContextLost()) this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private framing(name: ViewName) {
    const { from, to } = VIEWS[name];
    const target = new THREE.Vector3(...to);
    const offset = new THREE.Vector3(...from).sub(target);
    const { aspect } = this.camera;
    const height = this.host.clientHeight;
    // The test stand and its flame are wide, so a narrow screen backs away until 1.2 m fits either side.
    const wide = name === 'test' ? Math.max(1, 1.2 / (Math.tan(THREE.MathUtils.degToRad(21)) * aspect * offset.length())) : 1;
    offset.multiplyScalar(wide * (aspect < 1 ? Math.min(1.45, 1 / aspect ** 0.5) : 1) * (height / Math.max(height - OVERLAY, height / 2)));
    return { target, position: target.clone().add(offset) };
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.shareInput();
    this.camera.aspect = w / h;
    // Centre the scene in the space above the view buttons.
    this.camera.setViewOffset(w, h, 0, OVERLAY / 2, w, h);
    // Keep the chosen view framed until the visitor moves the camera.
    if (this.view && !this.move && !this.pilot) {
      const { position, target } = this.framing(this.view);
      this.camera.position.copy(position);
      this.controls.target.copy(target);
    }
  }

  /** Words for screen readers. */
  describe(text: string) {
    this.renderer.domElement.setAttribute('aria-label', `${text} Arrow keys turn the view, plus and minus zoom.`);
  }

  private readonly onContextLost = () => this.onLost?.();

  /** Inside a longer page, the wheel and vertical swipes belong to the page. */
  private readonly shareInput = () => {
    const page = document.scrollingElement;
    const alone = !!document.fullscreenElement || (window.self === window.top && (!page || page.scrollHeight <= window.innerHeight + 2));
    this.controls.enableZoom = alone || this.engaged;
    this.renderer.domElement.style.touchAction = alone ? 'none' : 'pan-y';
    if (this.controls.enableZoom) this.host.classList.remove('vslv-wheel-hint');
  };
  private readonly engage = () => { this.engaged = true; this.shareInput(); };
  private readonly disengage = () => { this.engaged = false; this.shareInput(); };
  private hintTimer = 0;
  private readonly onWheel = () => {
    if (this.controls.enableZoom) return;
    this.host.classList.add('vslv-wheel-hint');
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.host.classList.remove('vslv-wheel-hint'), 1400);
  };

  private readonly onUserMove = () => {
    this.move = null;
    this.view = null;
    this.pilot?.();
  };

  private readonly onKey = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const s = new THREE.Spherical().setFromVector3(offset);
    switch (event.key) {
      case 'ArrowLeft': s.theta -= 0.12; break;
      case 'ArrowRight': s.theta += 0.12; break;
      case 'ArrowUp': s.phi -= 0.08; break;
      case 'ArrowDown': s.phi += 0.08; break;
      case '+': case '=': s.radius *= 0.9; break;
      case '-': case '_': s.radius *= 1.1; break;
      default: return;
    }
    event.preventDefault();
    this.onUserMove();
    s.phi = THREE.MathUtils.clamp(s.phi, 0.05, this.controls.maxPolarAngle);
    this.camera.position.copy(this.controls.target).add(offset.setFromSpherical(s));
  };

  /** Lowers resolution and grass, step by step, while the frame rate stays under 28 fps for 4 seconds. */
  private adapt(delta: number) {
    const { pace } = this;
    if (!pace || delta > 1) return; // still loading, or returning from a hidden tab
    pace.time += delta;
    if (pace.time > 0) pace.frames++;
    if (pace.time < 2) return;
    pace.slow = pace.frames / pace.time < 28 ? pace.slow + 1 : 0;
    pace.time = pace.frames = 0;
    const ratio = this.renderer.getPixelRatio();
    if (pace.slow < 2 || ratio <= 0.6) return;
    pace.slow = 0;
    this.renderer.setPixelRatio(Math.max(0.6, ratio * 0.8));
    this.environment.thinGrass(0.75);
  }

  private readonly frame = (now: number) => {
    this.timer.update(now);
    this.adapt(this.timer.getDelta());
    const dt = Math.min(this.timer.getDelta(), 0.1);
    if (!this.stillness.matches) this.environment.update(this.timer.getElapsed());
    if (this.pilot) {
      this.onFrame?.(dt);
      this.renderer.render(this.world ?? this.scene, this.camera);
      return;
    }
    if (this.move) {
      const m = this.move;
      m.t = Math.min(1, m.t + dt / 0.9);
      const k = 1 - (1 - m.t) ** 3;
      this.camera.position.lerpVectors(m.from, m.to, k);
      this.controls.target.lerpVectors(m.fromT, m.toT, k);
      if (m.t === 1) this.move = null;
    }
    // Panning stays near the pad.
    const t = this.controls.target;
    t.set(THREE.MathUtils.clamp(t.x, -6, 6), THREE.MathUtils.clamp(t.y, 0.2, 5), THREE.MathUtils.clamp(t.z, -6, 6));
    this.controls.update(dt);
    const p = this.camera.position;
    // Low over the dirt, but above the blades where grass grows.
    p.y = Math.max(p.y, heightAt(p.x, p.z) + 0.25 + 0.75 * (1 - dirtAt(p.x, p.z)));
    this.camera.updateMatrixWorld();
    this.onFrame?.(dt);
    this.testStand.tick(dt, this.renderer.domElement.height, this.stillness.matches);
    this.renderer.render(this.scene, this.camera);
  };
}

/** Expands quantized attributes, so the geometry can be transformed freely. */
function toFloat(source: THREE.BufferGeometry) {
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) {
    const a = source.getAttribute(name);
    const out = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
    g.setAttribute(name, new THREE.BufferAttribute(out, 3));
  }
  g.setIndex(source.index);
  return g;
}
