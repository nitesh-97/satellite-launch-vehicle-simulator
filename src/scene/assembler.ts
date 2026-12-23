import * as THREE from 'three';
import { ORDER, SEQUENCE, STEPS, isPart, type PartId } from '../assembly';
import { PAD } from '../config/vehicle';
import { CUT_FACING } from './internals';
import type { Label } from './labels';
import type { Rocket } from './rocket';

/** Where the rocket is put together: its aft end on the assembly stand. */
export const BENCH = new THREE.Vector3(1.9, 0.5, 0.2);
const ON_PAD = new THREE.Vector3(0, PAD.aft, 0);

/** Directions on screen when the cutaway faces the camera. */
const RIGHT = new THREE.Vector3(CUT_FACING.z, 0, -CUT_FACING.x);
/** Exploded position of each part: metres to the right and up from where it fits. */
const EXPLODED: Record<PartId, [right: number, up: number]> = {
  airframe: [0, 0],
  motor: [-0.42, 0.02], fins: [0.52, 0.02],
  main: [0.4, 0], avionics: [-0.4, -0.03], drogue: [-0.4, 0], payload: [-0.4, 0.04], nose: [0.42, 0.08],
};
const SNAP = 44; // px between a part and its place
const REACH = 44; // px around a part that still counts as touching it
const AUTO_STEP = 0.85; // s
const RELEASE = 3.4; // seconds to show the release test

const smooth = (from: number, to: number, value: number) => {
  const t = THREE.MathUtils.clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

export interface AssemblerEvents {
  /** The next step is done: a part reached its place, the release was tested, or the rocket reached its rail. */
  onFit(): void;
  onSelect(part: PartId): void;
  /** A part was brought to the rocket before its turn. */
  onTooEarly(part: PartId): void;
  onAutoChange(running: boolean): void;
}

interface Drag { part: PartId | null; plane: THREE.Plane; grab: THREE.Vector3; start: THREE.Vector3; id: number }

/** The assembly stage in the scene: exploded parts, dragging, snapping and lifting onto the rail. */
export class Assembler {
  /** Steps done. */
  private fitted = 0;
  private active = false;
  private auto: number | null = null;
  private drag: Drag | null = null;
  private lift: { from: THREE.Vector3; to: THREE.Vector3; t: number } | null = null;
  /** Seconds into the release test. */
  private release: number | null = null;
  private readonly current = new Map<PartId, THREE.Vector3>();
  private readonly centres = new Map<PartId, THREE.Vector3>();
  private readonly stand = createStand();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly scratch = new THREE.Vector3();
  private readonly canvas: HTMLCanvasElement;

  constructor(
    scene: THREE.Scene, private readonly host: HTMLElement, private readonly camera: THREE.PerspectiveCamera,
    private readonly rocket: Rocket, private readonly stillness: MediaQueryList, private readonly events: AssemblerEvents,
  ) {
    this.canvas = host.querySelector('canvas')!;
    scene.add(this.stand, rocket.ghost);
    this.stand.visible = false;
    // Capture runs before the camera controls, which then never see a drag that starts on a part.
    host.addEventListener('pointerdown', this.onDown, true);
    this.canvas.addEventListener('pointermove', this.onMove);
    this.canvas.addEventListener('pointerup', this.onUp);
    this.canvas.addEventListener('pointercancel', this.onUp);
    this.canvas.addEventListener('touchstart', this.onTouch, { passive: false });
  }

  /** Shows the stage with this many steps done, without animating. */
  enter(fitted: number) {
    this.active = true;
    this.fitted = fitted;
    this.stand.visible = true;
    this.lift = null;
    this.endRelease();
    this.rocket.group.position.copy(fitted === STEPS ? ON_PAD : BENCH);
    for (const part of ORDER) this.move(part, this.target(part));
    this.refresh();
  }

  /** Puts the finished rocket back on the pad for the other stages. */
  leave() {
    if (!this.active) return;
    this.active = false;
    this.setAuto(false);
    this.drag = null;
    this.lift = null;
    this.endRelease();
    this.stand.visible = false;
    this.canvas.style.cursor = '';
    this.rocket.setGhost([]);
    this.rocket.group.position.copy(ON_PAD);
    for (const part of ORDER) this.move(part, new THREE.Vector3());
  }

  /** Moves on to this many finished steps, animating the difference. */
  setFitted(fitted: number) {
    const wasMounted = this.fitted === STEPS;
    this.fitted = fitted;
    this.drag = null;
    this.endRelease();
    if (SEQUENCE[fitted - 1] === 'release' && !this.stillness.matches) this.release = 0;
    if (fitted === STEPS || wasMounted) {
      this.lift = { from: this.rocket.group.position.clone(), to: fitted === STEPS ? ON_PAD : BENCH, t: 0 };
    } else {
      this.rocket.group.position.copy(BENCH);
    }
    if (fitted === STEPS) this.setAuto(false);
    this.refresh();
  }

  setAuto(on: boolean) {
    if (on === (this.auto !== null)) return;
    this.auto = on ? AUTO_STEP * 0.6 : null; // the first part follows quickly
    this.events.onAutoChange(on);
  }

  /** Call after the design changes. */
  refresh() {
    this.centres.clear();
    if (!this.active) return;
    const { ghost, group } = this.rocket;
    const next = SEQUENCE[this.fitted];
    if (next && next !== 'rail') {
      this.rocket.setGhost(isPart(next) ? [next] : []);
      ghost.position.copy(BENCH);
    } else {
      this.rocket.setGhost(this.fitted === STEPS ? [] : ['airframe', 'nose', 'fins']);
      ghost.position.copy(ON_PAD);
    }
    group.updateMatrixWorld(true);
  }

  labels(names: Record<PartId, string>): Label[] {
    if (!this.active || this.lift || this.release !== null) return [];
    if (this.mounting) {
      return [
        { id: 'rocket', text: 'Drag to the rail', side: 'right', strong: true, position: this.rocket.group.position.clone().setY(this.rocket.group.position.y + 1.1) },
        { id: 'rail', text: 'Guide rail', side: 'left', position: ON_PAD.clone().setY(ON_PAD.y + 1.1) },
      ];
    }
    const next = SEQUENCE[this.fitted];
    return this.loose.map((part) => ({
      id: part, text: part === next ? `Next: ${names[part]}` : names[part], strong: part === next,
      side: EXPLODED[part][0] < 0 ? 'left' as const : 'right' as const,
      position: this.centre(part).clone(),
    }));
  }

  update(dt: number) {
    if (!this.active) return;
    const still = this.stillness.matches;
    if (this.lift) {
      const l = this.lift;
      l.t = still ? 1 : Math.min(1, l.t + dt / 1.5);
      const k = l.t * l.t * (3 - 2 * l.t);
      this.rocket.group.position.lerpVectors(l.from, l.to, k);
      this.rocket.group.position.y += Math.sin(k * Math.PI) * 0.12;
      this.rocket.updateCut();
      if (l.t === 1) this.lift = null;
    } else if (this.release !== null) {
      this.release += dt;
      this.showRelease(this.release);
      if (this.release >= RELEASE) this.endRelease();
    } else if (this.mounting && this.drag?.part !== null) {
      // Let go before reaching the rail: glide back to the stand.
      this.approach(this.rocket.group.position, BENCH, still ? 1 : 1 - Math.exp(-dt * 8));
      this.rocket.updateCut();
    }
    for (const part of ORDER) {
      if (this.drag?.part === part) continue;
      const now = this.current.get(part)!;
      if (this.approach(now, this.target(part), still ? 1 : 1 - Math.exp(-dt * 8))) this.move(part, now);
    }
    if (this.auto !== null && !this.lift && !this.drag && this.release === null) {
      this.auto += dt;
      if (this.auto >= AUTO_STEP) {
        this.auto = 0;
        this.events.onFit();
      }
    }
  }

  dispose() {
    this.host.removeEventListener('pointerdown', this.onDown, true);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onUp);
    this.canvas.removeEventListener('touchstart', this.onTouch);
    this.stand.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
  }

  /** Everything is fitted, and the rocket is waiting to go on its rail. */
  private get mounting() { return SEQUENCE[this.fitted] === 'rail'; }

  /** Parts not fitted yet. */
  private get loose() { return SEQUENCE.slice(this.fitted).filter(isPart); }

  /** The nose comes off, then the body opens at the middle band, and both go back. */
  private showRelease(t: number) {
    const back = 1 - smooth(RELEASE - 0.9, RELEASE, t);
    const forward = 0.2 * smooth(1.2, 1.6, t) * back, nose = forward + 0.3 * smooth(0.1, 0.5, t) * back;
    const up = (y: number) => ({ shift: new THREE.Vector3(0, y, 0), turn: new THREE.Quaternion() });
    this.rocket.setPose('nose', up(nose));
    this.rocket.setPose('forward', up(forward));
  }

  private endRelease() {
    this.release = null;
    this.rocket.setPose('nose', null);
    this.rocket.setPose('forward', null);
  }

  private target(part: PartId) {
    if (SEQUENCE.indexOf(part) < this.fitted) return this.scratch.set(0, 0, 0);
    const [right, up] = EXPLODED[part];
    return this.scratch.copy(RIGHT).multiplyScalar(right).setY(up);
  }

  private move(part: PartId, offset: THREE.Vector3) {
    this.current.set(part, offset.clone());
    this.rocket.setOffset(part, offset);
  }

  /** Eases `value` toward `target`. False once it has arrived. */
  private approach(value: THREE.Vector3, target: THREE.Vector3, k: number) {
    const distance = value.distanceTo(target);
    if (distance === 0) return false;
    if (distance < 0.0005) value.copy(target);
    else value.lerp(target, k);
    return true;
  }

  /** World position of a part's middle, at its current offset. */
  private centre(part: PartId, fitted = false) {
    let home = this.centres.get(part);
    if (!home) {
      this.rocket.group.updateMatrixWorld(true);
      const box = new THREE.Box3();
      for (const mesh of this.rocket.meshesOf(part)) box.expandByObject(mesh);
      home = box.getCenter(new THREE.Vector3()).sub(this.rocket.group.position).sub(this.current.get(part) ?? new THREE.Vector3());
      this.centres.set(part, home);
    }
    const point = home.clone().add(this.rocket.group.position);
    return fitted ? point : point.add(this.current.get(part)!);
  }

  /** Distance on screen between two world points, in px. */
  private gap(a: THREE.Vector3, b: THREE.Vector3) {
    const { clientWidth: w, clientHeight: h } = this.host;
    const p = a.clone().project(this.camera), q = b.clone().project(this.camera);
    return Math.hypot(((p.x - q.x) * w) / 2, ((p.y - q.y) * h) / 2);
  }

  private aim(event: PointerEvent) {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((event.clientX - r.left) / r.width) * 2 - 1, 1 - ((event.clientY - r.top) / r.height) * 2);
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  /** What the pointer is on: a loose part, `null` for the finished rocket, or nothing. */
  private pick(event: PointerEvent): PartId | null | undefined {
    if (this.lift || this.release !== null || this.fitted === STEPS) return undefined;
    this.aim(event);
    if (this.mounting) {
      return this.raycaster.intersectObject(this.rocket.group, true).length ? null : undefined;
    }
    let best: PartId | undefined, nearest = Infinity;
    const { loose } = this;
    for (const part of loose) {
      const [hit] = this.raycaster.intersectObjects(this.rocket.meshesOf(part), true);
      if (hit && hit.distance < nearest) { nearest = hit.distance; best = part; }
    }
    if (best) return best;
    // Small parts are easy to miss with a finger.
    const at = this.raycaster.ray.at(1, new THREE.Vector3());
    nearest = REACH;
    for (const part of loose) {
      const gap = this.gap(at, this.centre(part));
      if (gap < nearest) { nearest = gap; best = part; }
    }
    return best;
  }

  /** Carrying a part must not scroll the page around the simulator. */
  private readonly onTouch = (event: TouchEvent) => {
    if (this.drag && event.cancelable) event.preventDefault();
  };

  private readonly onDown = (event: PointerEvent) => {
    if (!this.active || event.target !== this.canvas || !event.isPrimary || event.button !== 0) return;
    const part = this.pick(event);
    if (part === undefined) return;
    event.stopPropagation();
    this.setAuto(false);
    const start = part ? this.current.get(part)!.clone() : this.rocket.group.position.clone();
    const middle = part ? this.centre(part) : start.clone().setY(start.y + 0.9);
    const facing = this.camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(facing, middle);
    const grab = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3()) ?? middle;
    this.drag = { part, plane, grab, start, id: event.pointerId };
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.style.cursor = 'grabbing';
    if (part) this.events.onSelect(part);
  };

  private readonly onMove = (event: PointerEvent) => {
    if (!this.active) return;
    const { drag } = this;
    if (!drag) {
      if (event.pointerType === 'mouse' && !event.buttons) this.canvas.style.cursor = this.pick(event) === undefined ? '' : 'grab';
      return;
    }
    if (event.pointerId !== drag.id) return;
    this.aim(event);
    const point = this.raycaster.ray.intersectPlane(drag.plane, new THREE.Vector3());
    if (!point) return;
    const to = drag.start.clone().add(point.sub(drag.grab));
    if (!drag.part) {
      to.y = Math.max(to.y, BENCH.y - 0.05);
      this.rocket.group.position.copy(to);
      this.rocket.updateCut();
      // The rail is farther away than the stand, so the two never line up along their whole length.
      const near = [0, 0.95, 1.9].some((up) => {
        const lift = new THREE.Vector3(0, up, 0);
        return this.gap(to.clone().add(lift), lift.add(ON_PAD)) < SNAP * 1.3;
      });
      if (near) this.fit();
      return;
    }
    this.move(drag.part, to);
    if (this.gap(this.centre(drag.part), this.centre(drag.part, true)) > SNAP) return;
    if (drag.part === SEQUENCE[this.fitted]) this.fit();
    else {
      this.events.onTooEarly(drag.part);
      this.drop();
    }
  };

  private readonly onUp = (event: PointerEvent) => {
    if (this.drag?.id === event.pointerId) this.drop();
  };

  private fit() {
    this.drop();
    this.events.onFit();
  }

  private drop() {
    this.drag = null;
    this.canvas.style.cursor = '';
  }
}

/** Steel ring on three legs, which holds the body tube upright. */
function createStand() {
  const group = new THREE.Group();
  group.name = 'Assembly stand';
  const steel = new THREE.MeshStandardMaterial({ color: 0xd5d8da, roughness: 0.42, metalness: 0.55 });
  const concrete = new THREE.MeshStandardMaterial({ color: 0xdcdcd6, roughness: 0.92 });
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.y = y;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  add(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 48), concrete, 0.025);
  add(new THREE.TorusGeometry(0.082, 0.008, 10, 40).rotateX(Math.PI / 2), steel, BENCH.y - 0.004);
  const top = new THREE.Vector3(), foot = new THREE.Vector3();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 3; // between the fins
    top.set(Math.cos(a) * 0.082, BENCH.y - 0.004, Math.sin(a) * 0.082);
    foot.set(Math.cos(a) * 0.3, 0.05, Math.sin(a) * 0.3);
    const leg = add(new THREE.CylinderGeometry(0.009, 0.009, top.distanceTo(foot), 10), steel, 0);
    leg.position.copy(top).add(foot).multiplyScalar(0.5);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(foot).normalize());
  }
  group.position.set(BENCH.x, 0, BENCH.z);
  return group;
}
