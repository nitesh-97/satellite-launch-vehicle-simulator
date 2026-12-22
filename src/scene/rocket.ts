import * as THREE from 'three';
import type { PartId } from '../assembly';
import type { VehicleConfig } from '../config/vehicle';
import { CUT_PLANES, Internals } from './internals';

/** Forward end of each airframe joint, as a fraction of the body tube from the aft end. */
const JOINTS = [0.008, 0.52, 0.985];

/** Which assembly part each mesh belongs to, by name. */
const PART_NAMES: [RegExp, PartId][] = [
  [/^(Body|Band|Slot|Name|Lug)/, 'airframe'],
  [/^Fin/, 'fins'],
  [/^Nose$/, 'nose'],
  [/^(Casing|Bulkhead|Grain|Centring|Nozzle)/, 'motor'],
  [/^(Main|Drogue|Shock|Actuator)/, 'recovery'],
  [/^Avionics/, 'avionics'],
  [/^Picosat/, 'payload'],
];
export const partOf = (name: string) => PART_NAMES.find(([pattern]) => pattern.test(name))?.[1];

/**
 * KSLV, built from its configuration. The origin is the aft end of the body
 * tube and +Y points to the nose. Call `update` whenever the design changes.
 */
export class Rocket {
  readonly group = new THREE.Group();

  /** See-through copy that shows where the next part goes. Not part of `group`. */
  readonly ghost = new THREE.Group();

  // The cut follows the rocket, and the nose separately while it is off the rocket.
  private readonly cut = CUT_PLANES.map((p) => p.clone());
  private readonly noseCut = CUT_PLANES.map((p) => p.clone());
  private readonly offsets = new Map<PartId, THREE.Vector3>();
  private ghosted: PartId[] = [];
  private readonly ghostMaterial = new THREE.MeshBasicMaterial({
    color: 0x5dff62, transparent: true, opacity: 0.3, depthWrite: false,
  });

  private readonly materials = {
    body: new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.38, metalness: 0.1 }),
    /** The cutaway opens the body tube, and the nose below. */
    shell: new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.38, metalness: 0.1, side: THREE.DoubleSide }),
    nose: new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.38, metalness: 0.1, side: THREE.DoubleSide }),
    band: new THREE.MeshStandardMaterial({ color: 0xe9ebe8, roughness: 0.5 }),
    slot: new THREE.MeshStandardMaterial({ color: 0xed8d0e, roughness: 0.6 }),
    fin: new THREE.MeshStandardMaterial({ color: 0x16e020, roughness: 0.5 }),
    nozzle: new THREE.MeshStandardMaterial({
      color: 0x4a3a36, roughness: 0.45, metalness: 0.7, side: THREE.DoubleSide,
    }),
    lug: new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.35, metalness: 0.8 }),
  };
  private readonly decal = createDecal();
  private noseGeometry: THREE.BufferGeometry | null = null;
  private config: VehicleConfig;
  private internals: Internals | null = null;

  constructor(config: VehicleConfig) {
    this.group.name = 'KSLV';
    this.config = config;
    this.build();
  }

  /** Supplies the modelled nose cone, authored at 150 mm x 630 mm. */
  setNoseGeometry(geometry: THREE.BufferGeometry) {
    this.noseGeometry = geometry;
    this.build();
  }

  update(config: VehicleConfig) {
    this.config = config;
    this.build();
  }

  /** Opens the airframe to show what is inside. */
  setCutaway(open: boolean) {
    if (open === !!this.internals) return;
    this.internals?.dispose();
    this.internals?.group.removeFromParent();
    this.internals = open ? new Internals(this.config) : null;
    const shell = [this.materials.shell, this.materials.nose, this.materials.band, this.materials.slot, ...(this.decal ? [this.decal] : [])];
    for (const material of shell) {
      material.clippingPlanes = open ? (material === this.materials.nose ? this.noseCut : this.cut) : null;
      material.clipIntersection = open;
      material.clipShadows = open;
      material.needsUpdate = true;
    }
    this.build();
  }

  /** Moves a part away from its fitted position. Lasts until changed, through design updates too. */
  setOffset(part: PartId, offset: THREE.Vector3) {
    this.offsets.set(part, offset.clone());
    this.place();
  }

  offsetOf(part: PartId) {
    return this.offsets.get(part) ?? new THREE.Vector3();
  }

  /** Shows see-through copies of these parts where they belong. */
  setGhost(parts: PartId[]) {
    if (parts.join() === this.ghosted.join()) return;
    this.ghosted = parts;
    this.buildGhost();
  }

  /** The meshes of one part. */
  meshesOf(part: PartId) {
    const found: THREE.Object3D[] = [];
    for (const parent of [this.group, this.internals?.group]) {
      for (const child of parent?.children ?? []) if (partOf(child.name) === part) found.push(child);
    }
    return found;
  }

  /** Keeps the cutaway lined up. Call after moving `group`. */
  updateCut() {
    const { x, z } = this.group.position;
    const nose = this.offsets.get('nose');
    this.cut.forEach((plane, i) => {
      const { normal } = plane;
      plane.constant = -(normal.x * x + normal.z * z);
      this.noseCut[i].constant = plane.constant - (nose ? normal.x * nose.x + normal.z * nose.z : 0);
    });
  }

  private place() {
    for (const parent of [this.group, this.internals?.group]) {
      for (const child of parent?.children ?? []) {
        const part = partOf(child.name);
        if (!part) continue;
        const home = (child.userData.home ??= child.position.clone()) as THREE.Vector3;
        child.position.copy(home);
        const offset = this.offsets.get(part);
        if (offset) child.position.add(offset);
      }
    }
    this.updateCut();
  }

  private buildGhost() {
    this.ghost.clear(); // geometry belongs to the real parts
    for (const part of this.ghosted) {
      for (const source of this.meshesOf(part)) {
        const copy = source.clone();
        copy.position.copy(source.userData.home as THREE.Vector3);
        copy.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          o.material = this.ghostMaterial;
          o.castShadow = o.receiveShadow = false;
        });
        this.ghost.add(copy);
      }
    }
  }

  /** Label anchors inside the cutaway, in the rocket's own space. */
  get partLabels() {
    return this.internals?.labels ?? [];
  }

  dispose() {
    this.ghost.clear();
    this.ghostMaterial.dispose();
    this.clear();
    this.internals?.dispose();
    this.noseGeometry?.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    this.decal?.map?.dispose();
    this.decal?.dispose();
  }

  private clear() {
    this.internals?.group.removeFromParent();
    for (const mesh of [...this.group.children] as THREE.Mesh[]) {
      if (mesh.geometry !== this.noseGeometry) mesh.geometry.dispose();
      this.group.remove(mesh);
    }
  }

  private add(name: string, geometry: THREE.BufferGeometry, material: THREE.Material) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  private build() {
    this.clear();
    const { diameter, length, noseLength, fins, nozzle } = this.config;
    const m = this.materials;
    const r = diameter / 2;
    const tube = length - noseLength;

    this.add('Body', new THREE.CylinderGeometry(r, r, tube, 64, 1, !!this.internals).translate(0, tube / 2, 0), m.shell);

    JOINTS.forEach((at, i) => {
      const h = 0.012;
      this.add(`Band ${i + 1}`,
        new THREE.CylinderGeometry(r * 1.012, r * 1.012, h, 64, 1, !!this.internals).translate(0, at * tube, 0), m.band);
    });

    // Three orange slots, set midway between the fins.
    const slotLength = tube * 0.3;
    for (let i = 0; i < 3; i++) {
      const slot = this.add(`Slot ${i + 1}`, new THREE.CapsuleGeometry(0.011, slotLength, 6, 16), m.slot);
      const a = finAngle(i, 3) + Math.PI / 3;
      slot.scale.z = 0.25;
      slot.position.set(Math.cos(a) * r, tube * 0.76, Math.sin(a) * r);
      slot.rotation.y = Math.PI / 2 - a;
    }

    const modelled = this.config.noseShape === 'ogive' ? this.noseGeometry : null;
    const nose = this.add('Nose', modelled ?? noseShape(this.config.noseShape, r, noseLength), m.nose);
    nose.position.y = tube;
    if (modelled) {
      // The lowest 90 mm of the model is the shoulder that slides into the tube.
      const stretch = noseLength / (0.63 - 0.09);
      nose.scale.set(diameter / 0.15, stretch, diameter / 0.15);
      nose.position.y -= 0.09 * stretch;
    }

    if (this.internals) {
      this.internals.update(this.config);
      this.group.add(this.internals.group);
    }

    this.add('Nozzle', nozzleGeometry(nozzle.throat / 2, nozzle.exit / 2, r), m.nozzle);

    // Launch lugs run on the rail, on the -X side.
    for (const [i, at] of [0.1, 0.6].entries()) {
      this.add(`Lug ${i + 1}`,
        new THREE.BoxGeometry(0.024, 0.045, 0.02).translate(-r - 0.01, at * tube, 0), m.lug);
    }

    for (let i = 0; i < fins.count; i++) {
      const angle = finAngle(i, fins.count);
      const fin = this.add(`Fin ${i + 1}`, finGeometry(fins, 0), m.body);
      const panel = this.add(`Fin panel ${i + 1}`, finGeometry(fins, 0.16), m.fin);
      for (const mesh of [fin, panel]) {
        mesh.rotation.y = -angle;
        mesh.position.set(Math.cos(angle) * r, 0.012, Math.sin(angle) * r);
      }
    }

    if (this.decal) {
      const height = tube * 0.3;
      const arc = height / 4 / r;
      const facing = Math.PI / 4; // toward the default camera
      this.add('Name', new THREE.CylinderGeometry(
        r * 1.004, r * 1.004, height, 24, 1, true, facing - arc / 2, arc,
      ).translate(0, tube * 0.345, 0), this.decal).castShadow = false;
    }
    this.place();
    this.buildGhost();
  }
}

/** The first fin points to +X, away from the rail. */
function finAngle(index: number, count: number) {
  return (index / count) * Math.PI * 2;
}

/** Trapezoidal fin in the XY plane: root on x = 0, aft edge at y = 0. */
function finGeometry(fins: VehicleConfig['fins'], inset: number) {
  const { root, tip, span, sweep, thickness } = fins;
  // Measured from the aft end: the leading edge drops by the sweep toward the tip.
  const points: [number, number][] = [
    [0, 0], [0, root], [span, root - sweep], [span, root - sweep - tip],
  ];
  const cx = points.reduce((s, p) => s + p[0], 0) / 4;
  const cy = points.reduce((s, p) => s + p[1], 0) / 4;
  const k = 1 - inset * 2;
  const shape = new THREE.Shape(points.map(([x, y]) =>
    new THREE.Vector2(cx + (x - cx) * k, cy + (y - cy) * k)));
  const depth = inset ? thickness * 1.3 : thickness;
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
}

export function nozzleGeometry(throat: number, exit: number, body: number) {
  const bell = exit * 1.9;
  return new THREE.LatheGeometry([
    new THREE.Vector2(body * 0.96, 0.002),
    new THREE.Vector2(body * 0.8, -0.012),
    new THREE.Vector2(throat * 1.7, -0.014),
    new THREE.Vector2(throat * 1.5, -0.022),
    new THREE.Vector2(exit * 0.82, -0.014 - bell * 0.55),
    new THREE.Vector2(exit * 1.06, -0.014 - bell),
    new THREE.Vector2(exit, -0.014 - bell),
    new THREE.Vector2(throat, -0.016),
  ], 48);
}

/** Nose shapes in code. The ogive stands in for the modelled nose if that is missing. */
function noseShape(shape: VehicleConfig['noseShape'], r: number, length: number) {
  const rho = (r * r + length * length) / (2 * r);
  const radius = {
    ogive: (t: number) => Math.sqrt(rho * rho - (t * length) ** 2) + r - rho,
    cone: (t: number) => r * (1 - t),
    ellipse: (t: number) => r * Math.sqrt(1 - t * t),
  }[shape];
  const points = Array.from({ length: 41 }, (_, i) => {
    const t = Math.sin((i / 40) * (Math.PI / 2)); // closer together toward the tip
    return new THREE.Vector2(Math.max(0, radius(t)), t * length);
  });
  return new THREE.LatheGeometry(points, 48);
}

/** "KSLV" lettering that reads upward along the body. */
function createDecal() {
  if (typeof document === 'undefined') return null; // unit tests
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(128, 512);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#f2f4f1';
  ctx.font = '700 250px "Arial Narrow", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('KSLV', 0, 10, 940);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.5 });
}
