import * as THREE from 'three';
import { BASELINE, type VehicleConfig } from '../config/vehicle';

/**
 * The cutaway removes a wedge of the airframe between two fins. Angles run
 * from +X toward +Z, in degrees. The wedge must stay below 180.
 */
const CUT = { from: 5, to: 115 };
const rad = THREE.MathUtils.degToRad;

/** Direction the opening faces. */
export const CUT_FACING = new THREE.Vector3(Math.cos(rad(60)), 0, Math.sin(rad(60)));

/** Use with `clipIntersection`: only what lies inside the wedge is removed. The rocket's axis must stay at x = z = 0. */
export const CUT_PLANES = [
  new THREE.Plane(new THREE.Vector3(Math.sin(rad(CUT.from)), 0, -Math.cos(rad(CUT.from))), 0),
  new THREE.Plane(new THREE.Vector3(-Math.sin(rad(CUT.to)), 0, Math.cos(rad(CUT.to))), 0),
];

/** Stations of the bays, metres from the nose tip. */
const BAY = { payload: 0.5, avionics: 0.72, recovery: 0.95 };

export type PartLabel = { id: string; text: string; position: THREE.Vector3 };

/** Everything inside KSLV. The origin and axis match the rocket: aft end at y = 0. */
export class Internals {
  readonly group = new THREE.Group();
  labels: PartLabel[] = [];

  private readonly materials = {
    steel: new THREE.MeshStandardMaterial({ color: 0xaeb4b8, roughness: 0.4, metalness: 0.6 }),
    propellant: new THREE.MeshStandardMaterial({ color: 0xd9b27c, roughness: 0.85 }),
    graphite: new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.7, side: THREE.DoubleSide }),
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
    const { length, motor, nozzle } = config;
    const { grain, aft } = motor;
    const y = (station: number) => length - station;

    // Motor: three separate grains in a steel casing, with a bulkhead in front.
    const stack = grain.count * grain.length;
    const inner = grain.outer / 2 + 0.001;
    const front = aft - stack - 0.02;
    const back = 1.84;
    this.add('Casing', sectorTube(inner, inner + 0.004, back - front), m.steel, y(back));
    this.add('Bulkhead', new THREE.CylinderGeometry(inner, inner, 0.018, 48), m.steel, y(front - 0.004));
    for (let i = 0; i < grain.count; i++) {
      this.add(`Grain ${i + 1}`, sectorTube(grain.core / 2, grain.outer / 2, grain.length - 0.007),
        m.propellant, y(aft - i * grain.length) + 0.0035);
    }
    for (const at of [front + 0.03, back - 0.03]) {
      this.add('Centring ring', sectorTube(inner + 0.004, config.diameter / 2 - 0.003, 0.008), m.steel, y(at));
    }
    this.add('Nozzle insert', nozzleInsert(nozzle.throat / 2, inner), m.graphite, 0);

    // Recovery: packed size follows the parachute's canopy area.
    const pack = (config.recovery.mainDiameter / BASELINE.recovery.mainDiameter) ** (2 / 3);
    const bay = y(BAY.recovery);
    this.add('Main parachute', new THREE.CapsuleGeometry(0.044 * pack, 0.042 * pack, 6, 18), m.main, bay - 0.04);
    this.add('Drogue parachute', new THREE.CapsuleGeometry(0.03, 0.03, 6, 18), m.drogue, bay + 0.09);
    this.add('Shock cord', shockCord(bay - 0.12, bay + 0.14), m.cord, 0);
    for (const a of [35, 85]) {
      const actuator = this.add('Actuator', new THREE.CylinderGeometry(0.008, 0.008, 0.045, 12), m.steel, bay + 0.125);
      actuator.position.x = Math.cos(rad(a)) * 0.05;
      actuator.position.z = Math.sin(rad(a)) * 0.05;
    }

    // Avionics: a sled facing the opening.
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

    // Picosat: a 50 mm square unit whose height follows its mass.
    const height = THREE.MathUtils.clamp(0.075 * config.components.payload.mass, 0.045, 0.16);
    const sat = this.add('Picosat', new THREE.BoxGeometry(0.05, height, 0.05), m.solar, y(BAY.payload));
    sat.rotation.y = Math.PI / 2 - rad(60);
    for (const end of [-1, 1]) {
      const frame = this.add('Picosat frame', new THREE.BoxGeometry(0.054, 0.006, 0.054), m.gold, y(BAY.payload) + (end * height) / 2);
      frame.rotation.y = sat.rotation.y;
    }

    const label = (id: string, text: string, station: number, radius: number) => this.labels.push({
      id, text, position: CUT_FACING.clone().multiplyScalar(radius).setY(y(station)),
    });
    label('payload', 'Picosat', BAY.payload, 0.025);
    label('avionics', 'Avionics and sensors', BAY.avionics, 0.01);
    label('recovery', 'Parachutes', BAY.recovery, 0.04);
    label('propellant', 'Propellant', aft - stack / 2, grain.core / 2);
    label('nozzle', 'Nozzle', 1.885, 0.02);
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

/** Converging section that narrows from the chamber to the throat. */
function nozzleInsert(throat: number, chamber: number) {
  const profile = [
    [chamber, 0.06], [chamber - 0.004, 0.06], [throat, 0.012], [throat, 0], [chamber, 0], [chamber, 0.06],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  // Lathe angles run from +Z toward +X.
  return new THREE.LatheGeometry(profile, 48, rad(90 - CUT.from), rad(360 - (CUT.to - CUT.from)));
}

function shockCord(from: number, to: number) {
  const points = Array.from({ length: 40 }, (_, i) => {
    const t = i / 39;
    return new THREE.Vector3(
      CUT_FACING.x * 0.052 + Math.sin(t * 22) * 0.012, from + (to - from) * t, CUT_FACING.z * 0.052 - Math.sin(t * 22) * 0.007);
  });
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 60, 0.0025, 5);
}
