import * as THREE from 'three';
import type { VehicleConfig } from '../config/vehicle';
import type { Label } from './labels';
import { Plume } from './plume';
import { turned } from './turned';
import { CHAMBER_AFT, casingOf, nozzleContour, nozzleParts, nozzleScrews } from './nozzle';

/** Where the test stand is drawn, metres. The launch pad and rocket are hidden while it shows. */
export const TEST_SITE = new THREE.Vector3(2.4, 0, -2.2);
const AXIS = 0.66; // height of the motor's centre line
const FRONT = -0.42; // front of the motor, along X

/** The motor on its side, pushing against a load cell. */
export class TestStand {
  readonly group = new THREE.Group();
  private readonly motor = new THREE.Group();
  private readonly plume: Plume;
  private nozzleEnd = 0;
  private readonly materials = {
    concrete: new THREE.MeshStandardMaterial({ color: 0xdcdcd6, roughness: 0.92 }),
    frame: new THREE.MeshStandardMaterial({ color: 0x3d6b45, roughness: 0.55, metalness: 0.2 }),
    alloy: new THREE.MeshStandardMaterial({ color: 0xd6dadd, roughness: 0.34, metalness: 0.6 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xb4babd, roughness: 0.36, metalness: 0.65 }),
    nozzle: new THREE.MeshStandardMaterial({ color: 0x4a3a36, roughness: 0.45, metalness: 0.7, side: THREE.DoubleSide }),
    sensor: new THREE.MeshStandardMaterial({ color: 0xd8a93a, roughness: 0.4, metalness: 0.6 }),
    cable: new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.8 }),
  };

  constructor(config: VehicleConfig, puffs: number) {
    this.group.name = 'Test stand';
    this.group.position.copy(TEST_SITE);
    this.group.visible = false;
    this.plume = new Plume(puffs);
    const m = this.materials;
    this.box(m.concrete, 1.5, 0.34, 0.6, 0.02, 0.17);
    this.box(m.frame, 1.2, 0.03, 0.3, -0.03, 0.355);
    // Thrust wall with two braces behind it.
    this.box(m.frame, 0.035, 0.46, 0.28, FRONT - 0.115, 0.58);
    for (const z of [-0.1, 0.1]) {
      const brace = this.box(m.frame, 0.03, 0.42, 0.025, FRONT - 0.2, 0.53);
      brace.position.z = z;
      brace.rotation.z = -0.42;
    }
    const cell = this.mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.075, 28).rotateZ(Math.PI / 2), m.sensor, this.group);
    cell.position.set(FRONT - 0.055, AXIS, 0);
    // Data recorder.
    this.box(m.cable, 0.16, 0.1, 0.12, FRONT - 0.02, 0.42).position.z = 0.2;
    for (const [x, y] of [[FRONT - 0.055, AXIS - 0.03], [FRONT + 0.05, AXIS + 0.09]]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x, y, 0.02), new THREE.Vector3(x + 0.01, y - 0.02, 0.13), new THREE.Vector3(FRONT - 0.02, 0.46, 0.2),
      ]);
      this.mesh(new THREE.TubeGeometry(curve, 24, 0.0045, 6), m.cable, this.group);
    }
    this.motor.rotation.z = Math.PI / 2; // nozzle toward +X
    this.group.add(this.motor, this.plume.group);
    this.update(config);
  }

  update(config: VehicleConfig) {
    const { grain } = config.motor;
    for (const mesh of [...this.motor.children] as THREE.Mesh[]) mesh.geometry.dispose();
    this.motor.clear();
    const m = this.materials;
    const casing = casingOf(config.motor);
    const radius = casing.inner + casing.wall;
    const length = grain.count * grain.length + CHAMBER_AFT + 0.026;
    this.motor.position.set(FRONT + length, AXIS, 0);
    // An open aluminium tube with a closed front.
    this.mesh(turned([
      [[casing.inner, 0], [radius, 0]], [[radius, 0], [radius, length]], [[radius, length], [0, length]],
      [[0, length], [0, length - 0.02]], [[0, length - 0.02], [casing.inner, length - 0.02]], [[casing.inner, length - 0.02], [casing.inner, 0]],
    ]), m.alloy, this.motor);
    this.mesh(new THREE.CylinderGeometry(radius + 0.006, radius + 0.006, 0.024, 48).translate(0, length - 0.012, 0), m.alloy, this.motor);
    const { nozzle, seals, ring } = nozzleParts(config);
    for (const seal of seals) seal.dispose(); // hidden inside the casing
    this.mesh(nozzle, m.nozzle, this.motor);
    for (const part of [ring, ...nozzleScrews(config)]) this.mesh(part, m.sensor, this.motor);
    // Pressure sensor near the front. The motor lies on its side, so -X here points up.
    this.mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.05, 16).rotateZ(Math.PI / 2).translate(radius + 0.02, length - 0.05, 0), m.sensor, this.motor);
    // Two cradles under the casing.
    for (const f of [0.18, 0.82]) {
      const height = AXIS - radius - 0.36;
      this.mesh(new THREE.BoxGeometry(height, 0.03, 0.14).translate(-(radius + height / 2), length * f, 0), m.frame, this.motor);
      this.mesh(new THREE.TorusGeometry(radius + 0.006, 0.007, 8, 40).rotateX(Math.PI / 2).translate(0, length * f, 0), m.frame, this.motor);
    }
    this.nozzleEnd = FRONT + length - nozzleContour(config).exitAt;
    this.plume.group.position.set(this.nozzleEnd, AXIS, 0);
  }

  labels(): Label[] {
    const at = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z).add(TEST_SITE);
    return [
      { id: 'cell', text: 'Load cell', side: 'left', position: at(FRONT - 0.055, AXIS, 0.034) },
      { id: 'sensor', text: 'Pressure sensor', side: 'left', position: at(FRONT + 0.05, AXIS + 0.1) },
      { id: 'exhaust', text: 'Nozzle', side: 'right', position: at(this.nozzleEnd, AXIS, 0.02) },
    ];
  }

  setThrust(thrust: number) { this.plume.setThrust(thrust); }
  puff() { this.plume.puff(); }
  clear() { this.plume.clear(); }
  tick(dt: number, height: number, still: boolean) {
    if (this.group.visible) this.plume.update(dt, height, still);
  }

  dispose() {
    this.plume.dispose();
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    for (const m of Object.values(this.materials)) m.dispose();
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private box(material: THREE.Material, w: number, h: number, d: number, x: number, y: number) {
    const mesh = this.mesh(new THREE.BoxGeometry(w, h, d), material, this.group);
    mesh.position.set(x, y, 0);
    return mesh;
  }
}
