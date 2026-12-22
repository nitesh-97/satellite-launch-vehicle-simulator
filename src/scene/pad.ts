import * as THREE from 'three';
import { PAD } from '../config/vehicle';

/** Concrete slab, guide rail and the truss that holds it. */
export class LaunchPad {
  readonly group = new THREE.Group();
  private readonly steel = new THREE.MeshStandardMaterial({ color: 0xd5d8da, roughness: 0.42, metalness: 0.55 });
  private readonly concrete = new THREE.MeshStandardMaterial({ color: 0xdcdcd6, roughness: 0.92 });

  constructor() {
    this.group.name = 'Launch pad';
    const { slab, rail, truss } = PAD;
    this.box('Slab', this.concrete, slab.width, slab.height, slab.depth, slab.x, slab.height / 2);

    const railHeight = truss.height;
    const railY = slab.height + railHeight / 2;
    this.box('Rail', this.steel, 0.03, railHeight, rail.width, rail.x, railY);
    // Side flanges give the rail its slot.
    for (const z of [-1, 1]) {
      this.box('Rail flange', this.steel, 0.012, railHeight, 0.01, rail.x + 0.018, railY, z * 0.02);
    }
    // Narrow brackets, so the fins pass on either side.
    for (const f of [0.12, 0.37, 0.62, 0.87]) {
      const from = truss.x + 0.2;
      const to = rail.x - 0.01;
      this.box('Bracket', this.steel, to - from, 0.035, 0.03, (from + to) / 2, slab.height + f * railHeight);
    }
    // Flame deflector under the nozzle.
    const deflector = this.box('Deflector', this.steel, 0.34, 0.012, 0.34, 0.02, slab.height + 0.1);
    deflector.rotation.z = -0.5;
  }

  addTruss(geometry: THREE.BufferGeometry | null) {
    const mesh = new THREE.Mesh(geometry ?? simpleTruss(PAD.truss.height), this.steel);
    mesh.name = 'Truss';
    mesh.position.set(PAD.truss.x, PAD.slab.height, 0);
    mesh.castShadow = mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  dispose() {
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.steel.dispose();
    this.concrete.dispose();
  }

  private box(name: string, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z = 0) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }
}

/** Plain column used if the truss model cannot be loaded. */
function simpleTruss(height: number) {
  return new THREE.CylinderGeometry(0.2, 0.2, height, 4, 12, true).toNonIndexed().translate(0, height / 2, 0);
}
