import * as THREE from 'three';

/** Canopy width of the modelled parachute, metres. The lines meet at y = 0. */
const MODEL = 2.12;

export type ParachuteShape = {
  canopy: THREE.BufferGeometry;
  lines: THREE.BufferGeometry;
  /** The canopy crumpled on the ground. */
  pile: THREE.BufferGeometry;
};

export function withPile(canopy: THREE.BufferGeometry, lines: THREE.BufferGeometry): ParachuteShape {
  // A flat disc with more points than the canopy, so it can hold folds.
  const cloth = new THREE.RingGeometry(0.001, 1, 72, 14).rotateX(-Math.PI / 2);
  const p = cloth.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i)), r = Math.hypot(p.getX(i), p.getZ(i));
    const edge = 0.72 + 0.13 * Math.sin(a * 3 + 1) + 0.07 * Math.sin(a * 7) + 0.04 * Math.sin(a * 13 + 2);
    const fold = Math.sin(a * 9 + r * 5) * 0.5 + Math.sin(a * 5 - r * 11 + 1.3) * 0.35 + Math.sin(a * 16 + r * 3) * 0.2;
    p.setXYZ(i, Math.cos(a) * r * edge * 1.25, (0.13 + 0.09 * fold * Math.min(1, r * 2)) * (1 - r ** 4) - 0.03 * r ** 4, Math.sin(a) * r * edge * 0.85);
  }
  cloth.computeVertexNormals();
  return { canopy, lines, pile: cloth };
}

export const disposeShape = (shape: ParachuteShape) => Object.values(shape).forEach((g) => g.dispose());

/** A parachute whose lines meet at its origin. */
export class Parachute {
  readonly group = new THREE.Group();
  private readonly canopy: THREE.Mesh;
  private readonly lines: THREE.Mesh;
  private readonly pile: THREE.Mesh;
  private readonly cloth: THREE.MeshStandardMaterial;
  private readonly cord = new THREE.MeshStandardMaterial({ color: 0xf0efe6, roughness: 0.9, side: THREE.DoubleSide });
  private size = 1;

  constructor(name: string, color: number, shape: ParachuteShape) {
    // The glow stands in for sunlight coming through thin cloth.
    this.cloth = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.38, roughness: 0.85, side: THREE.DoubleSide });
    this.canopy = new THREE.Mesh(shape.canopy, this.cloth);
    this.lines = new THREE.Mesh(shape.lines, this.cord);
    this.pile = new THREE.Mesh(shape.pile, this.cloth);
    for (const mesh of [this.canopy, this.pile]) mesh.castShadow = mesh.receiveShadow = true;
    this.group.name = name;
    this.group.visible = false;
    this.group.add(this.canopy, this.lines, this.pile);
  }

  setShape(shape: ParachuteShape) {
    this.canopy.geometry = shape.canopy;
    this.lines.geometry = shape.lines;
    this.pile.geometry = shape.pile;
  }

  setDiameter(diameter: number) { this.size = diameter / MODEL; }

  /** Height from the point where the lines meet to the top. */
  get height() { return 2.55 * this.size; }

  /** 0 is packed, 1 is full. */
  open(amount: number) {
    this.group.visible = amount > 0;
    const width = this.size * (0.12 + 0.88 * amount);
    this.group.scale.set(width, this.size * (0.75 + 0.25 * Math.min(1, amount)), width);
    this.lines.visible = this.canopy.visible = true;
    this.pile.visible = false;
  }

  /** Lying on the ground: 0 is still up, 1 is flat. `ground` is the slope it lies on. */
  collapse(amount: number, ground: THREE.Quaternion) {
    const flat = amount > 0.8;
    this.group.scale.set(this.size, flat ? this.size : this.size * (1 - 1.15 * amount), this.size);
    this.group.quaternion.slerp(ground, amount);
    this.lines.visible = amount < 0.4;
    this.canopy.visible = !flat;
    this.pile.visible = flat;
  }

  dispose() {
    this.cloth.dispose();
    this.cord.dispose();
  }
}

/** Built-in shape, used until the model has loaded or if it is missing. */
export function simpleParachute(): ParachuteShape {
  const canopy = new THREE.SphereGeometry(1.06, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(1, 0.75, 1).translate(0, 1.7, 0);
  const strips: number[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2, w = 0.008;
    strips.push(0, 0, 0, Math.cos(a) * 1.02, 1.9, Math.sin(a) * 1.02, Math.cos(a + w) * 1.02, 1.9, Math.sin(a + w) * 1.02);
  }
  const lines = new THREE.BufferGeometry();
  lines.setAttribute('position', new THREE.Float32BufferAttribute(strips, 3));
  lines.computeVertexNormals();
  return withPile(canopy, lines);
}
