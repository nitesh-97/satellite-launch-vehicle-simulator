import * as THREE from 'three';
import { BASELINE, CASING, JOINT, canSatSize, type VehicleConfig } from '../config/vehicle';
import { casingOf, nozzleContour, nozzleScrews } from './nozzle';
import { CUT } from './turned';

const rad = THREE.MathUtils.degToRad;

/** Direction the opening faces. */
export const CUT_FACING = new THREE.Vector3(Math.cos(rad(60)), 0, Math.sin(rad(60)));

/** Use with `clipIntersection`: only what lies inside the wedge is removed. The rocket's axis must stay at x = z = 0. */
export const CUT_PLANES = [
  new THREE.Plane(new THREE.Vector3(Math.sin(rad(CUT.from)), 0, -Math.cos(rad(CUT.from))), 0),
  new THREE.Plane(new THREE.Vector3(-Math.sin(rad(CUT.to)), 0, Math.cos(rad(CUT.to))), 0),
];

/**
 * Stations of the bays, metres from the nose tip. The avionics sit between the parachutes:
 * the drogue leaves through the nose, and the main where the body opens at `JOINT`.
 */
const BAY = { payload: 0.565, drogue: 0.7, avionics: 0.87, main: 1.16 };

export type PartLabel = { id: string; text: string; position: THREE.Vector3 };

/** Everything inside KSLV. The origin and axis match the rocket: aft end at y = 0. */
export class Internals {
  readonly group = new THREE.Group();
  labels: PartLabel[] = [];

  private readonly materials = {
    steel: new THREE.MeshStandardMaterial({ color: 0xaeb4b8, roughness: 0.4, metalness: 0.6 }),
    alloy: new THREE.MeshStandardMaterial({ color: 0xd6dadd, roughness: 0.34, metalness: 0.6 }),
    liner: new THREE.MeshStandardMaterial({ color: 0x7a5a3c, roughness: 0.9 }),
    propellant: new THREE.MeshStandardMaterial({ color: 0xd9b27c, roughness: 0.85 }),
    main: new THREE.MeshStandardMaterial({ color: 0xe8541e, roughness: 0.9 }),
    drogue: new THREE.MeshStandardMaterial({ color: 0xf5c518, roughness: 0.9 }),
    cord: new THREE.MeshStandardMaterial({ color: 0xf0efe6, roughness: 0.9 }),
    board: new THREE.MeshStandardMaterial({ color: 0x14713f, roughness: 0.6 }),
    chip: new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.5 }),
    battery: new THREE.MeshStandardMaterial({ color: 0x2f6fd0, roughness: 0.5 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xd8a93a, roughness: 0.35, metalness: 0.7 }),
    solar: new THREE.MeshStandardMaterial({ color: 0x1d3a78, roughness: 0.3, metalness: 0.3 }),
  };

  constructor(config: VehicleConfig) {
    this.group.name = 'Internals';
    this.update(config);
  }

  update(config: VehicleConfig) {
    this.clear();
    this.labels = [];
    const m = this.materials;
    const { length, motor } = config;
    const { grain, aft } = motor;
    const y = (station: number) => length - station;

    // Motor: three separate grains in an aluminium casing with an insulating liner, and a bulkhead in front.
    const stack = grain.count * grain.length;
    const { inner, wall } = casingOf(motor);
    const front = aft - stack - 0.02;
    const back = length;
    this.add('Casing', sectorTube(inner, inner + wall, back - front), m.alloy, y(back));
    this.add('Casing liner', sectorTube(grain.outer / 2, inner, stack), m.liner, y(aft));
    this.add('Bulkhead', new THREE.CylinderGeometry(inner, inner, CASING.bulkhead, 48), m.alloy, y(front - 0.004));
    for (let i = 0; i < grain.count; i++) {
      this.add(`Grain ${i + 1}`, sectorTube(grain.core / 2, grain.outer / 2, grain.length - 0.007),
        m.propellant, y(aft - i * grain.length) + 0.0035);
    }
    for (const at of [front + 0.03, back - 0.06]) {
      this.add('Centring ring', sectorTube(inner + wall, config.diameter / 2 - 0.003, CASING.ring), m.alloy, y(at));
    }
    for (const screw of nozzleScrews(config, (a) => a < CUT.from || a > CUT.to)) this.add('Nozzle screw', screw, m.steel, 0);

    // Recovery: packed size follows the main parachute's canopy area.
    const pack = (config.recovery.mainDiameter / BASELINE.recovery.mainDiameter) ** (2 / 3);
    this.add('Main parachute', new THREE.CapsuleGeometry(0.05 * pack, 0.012 * pack, 6, 18), m.main, y(BAY.main));
    this.add('Main shock cord', shockCord(y(JOINT) - 0.01, y(BAY.avionics + 0.075)), m.cord, 0);
    this.add('Drogue parachute', new THREE.CapsuleGeometry(0.03, 0.03, 6, 18), m.drogue, y(BAY.drogue));
    this.add('Drogue shock cord', shockCord(y(BAY.avionics - 0.075), y(BAY.drogue - 0.04)), m.cord, 0);
    for (const [name, station] of [['Drogue actuator', 0.768], ['Main actuator', 1.06]] as const) {
      const actuator = this.add(name, new THREE.CylinderGeometry(0.008, 0.008, 0.045, 12), m.steel, y(station));
      actuator.position.x = Math.cos(rad(35)) * 0.05;
      actuator.position.z = Math.sin(rad(35)) * 0.05;
    }

    // Avionics: a sled facing the opening, closed in by a plate at each end.
    for (const at of [-0.07, 0.07]) this.add('Avionics plate', sectorTube(0.004, config.diameter / 2 - 0.003, 0.005), m.alloy, y(BAY.avionics + at));
    const sled = new THREE.Group();
    sled.name = 'Avionics';
    sled.position.y = y(BAY.avionics);
    sled.rotation.y = Math.PI / 2 - rad(60);
    this.group.add(sled);
    const fit = (name: string, material: THREE.Material, w: number, h: number, d: number, px: number, py: number, pz: number) => {
      const mesh = this.add(name, new THREE.BoxGeometry(w, h, d), material, py, sled);
      mesh.position.x = px;
      mesh.position.z = pz;
    };
    fit('Sled', m.board, 0.105, 0.125, 0.004, 0, 0, 0);
    fit('Flight computer', m.chip, 0.03, 0.03, 0.006, -0.025, 0.03, 0.005);
    fit('Accelerometer and gyroscope', m.chip, 0.012, 0.012, 0.005, 0.01, 0.042, 0.004);
    fit('Barometer', m.gold, 0.009, 0.009, 0.006, 0.01, 0.018, 0.005);
    fit('GPS', m.gold, 0.022, 0.022, 0.007, 0.034, 0.03, 0.005);
    fit('Battery', m.battery, 0.07, 0.032, 0.018, -0.008, -0.032, 0.011);
    fit('Telemetry radio', m.steel, 0.02, 0.03, 0.007, 0.039, -0.012, 0.005);

    const { diameter, height } = canSatSize(config.components.payload.mass);
    const sat = this.add('CanSat', new THREE.CylinderGeometry(diameter / 2, diameter / 2, height, 32), m.solar, y(BAY.payload));
    sat.rotation.y = Math.PI / 2 - rad(60);
    for (const end of [-1, 1]) {
      const lid = this.add('CanSat lid', new THREE.CylinderGeometry(diameter / 2 + 0.001, diameter / 2 + 0.001, 0.005, 32), m.gold, y(BAY.payload) + (end * (height - 0.005)) / 2);
      lid.rotation.y = sat.rotation.y;
    }

    const label = (id: string, text: string, station: number, radius: number) => this.labels.push({
      id, text, position: CUT_FACING.clone().multiplyScalar(radius).setY(y(station)),
    });
    label('payload', 'CanSat', BAY.payload, 0.04);
    label('drogue', 'Drogue parachute', BAY.drogue, 0.03);
    label('avionics', 'Avionics and sensors', BAY.avionics, 0.01);
    label('main', 'Main parachute', BAY.main, 0.05);
    label('propellant', 'Propellant', aft - stack / 2, grain.core / 2);
    label('nozzle', 'Nozzle', length - nozzleContour(config).throatAt, config.nozzle.throat / 2);
  }

  dispose() {
    this.clear();
    for (const m of Object.values(this.materials)) m.dispose();
  }

  private clear() {
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.group.clear();
  }

  private add(name: string, geometry: THREE.BufferGeometry, material: THREE.Material, y: number, parent: THREE.Object3D = this.group) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.y = y;
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
}

/** A solid tube with the cutaway wedge missing, standing on y = 0. */
function sectorTube(inner: number, outer: number, length: number) {
  // The shape's angles are mirrored when it is turned upright.
  const start = rad(-CUT.from), end = rad(-CUT.to);
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, end, start, true);
  shape.absarc(0, 0, inner, start, end, false);
  return new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false, curveSegments: 28 })
    .rotateX(-Math.PI / 2);
}

function shockCord(from: number, to: number) {
  const points = Array.from({ length: 40 }, (_, i) => {
    const t = i / 39;
    return new THREE.Vector3(
      CUT_FACING.x * 0.052 + Math.sin(t * 22) * 0.012, from + (to - from) * t, CUT_FACING.z * 0.052 - Math.sin(t * 22) * 0.007);
  });
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 60, 0.0025, 5);
}
