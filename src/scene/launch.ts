import * as THREE from 'three';
import { JOINT, PAD, canSatSize, type VehicleConfig } from '../config/vehicle';
import type { LaunchRun } from '../launchRun';
import { BREEZE, driftAt, flightAt, massProperties, simulateCanSat, type FlightResult, type CanSatDescent } from '../sim';
import { pathAt, surfaceAt } from './ground';
import type { Label } from './labels';
import { Parachute, disposeShape, simpleParachute, withPile, type ParachuteShape } from './parachute';
import { Flame, Smoke, spread } from './plume';
import { nozzleContour } from './nozzle';
import { COUPLER, type Piece, type Rocket } from './rocket';
import type { Viewer } from './viewer';

export type CameraName = 'ground' | 'chase' | 'onboard' | 'free';

const UP = new THREE.Vector3(0, 1, 0);
const HARNESS = 1.1; // body tube to the drogue, metres
const MAIN_HARNESS = 1.5; // motor section to the main parachute
/** How the parts hang once separated. Directions run from a part's aft end to its front. */
const FORWARD_HANG = new THREE.Vector3(0.37, -0.86, 0.37).normalize();
/** From the front of the forward section to the base of the nose, before and after the main parachute opens. */
const NOSE_HANG = [new THREE.Vector3(0.29, 0.2, 0.29), new THREE.Vector3(0.21, -0.12, 0.21)];

/** Where a part is and which way it points, by its aft end. */
interface Pose { at: THREE.Vector3; turn: THREE.Quaternion }
const blend = (a: Pose, b: Pose, t: number): Pose => ({ at: a.at.clone().lerp(b.at, t), turn: a.turn.clone().slerp(b.turn, t) });
/** A part lying on the ground, with a radius at each end. */
function lying(x: number, z: number, dx: number, dz: number, length: number, aft: number, front: number): Pose {
  const k = length / Math.hypot(dx, dz);
  const at = new THREE.Vector3(x, surfaceAt(x, z) + aft, z);
  const end = new THREE.Vector3(x + dx * k, 0, z + dz * k);
  end.y = surfaceAt(end.x, end.z) + front;
  return { at, turn: new THREE.Quaternion().setFromUnitVectors(UP, end.sub(at).normalize()) };
}
const STANDING = new THREE.Quaternion();
/** Where the ground camera stands. Beside the path, looking along it. */
const GROUND_CAMERA = new THREE.Vector3(7.5, 1.9, 9);

const smooth = (from: number, to: number, value: number) => {
  const t = THREE.MathUtils.clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Turns something level to lie on the ground around a point, averaged over `reach` metres. */
function groundTilt(x: number, z: number, reach: number) {
  const across = (surfaceAt(x + reach / 2, z) - surfaceAt(x - reach / 2, z)) / reach;
  const along = (surfaceAt(x, z + reach / 2) - surfaceAt(x, z - reach / 2)) / reach;
  return new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(-across, 1, -along).normalize());
}

/** Shows a flight at any moment. Everything but the smoke follows from the clock alone. */
export class LaunchScene {
  camera: CameraName = 'ground';
  private readonly root = new THREE.Group();
  private readonly flame = new Flame();
  /** Follows the rocket. Kept apart from it, because the rocket rebuilds its own meshes. */
  private readonly tail = new THREE.Group();
  private readonly smoke: Smoke;
  shape: ParachuteShape = simpleParachute();
  private readonly drogue = new Parachute('Drogue', 0xf5c518, this.shape);
  private readonly main = new Parachute('Main', 0xe8541e, this.shape);
  private readonly satChute = new Parachute('CanSat parachute', 0x3f86e8, this.shape);
  private readonly satellite = new THREE.Group();
  private readonly cordMaterial = new THREE.MeshStandardMaterial({ color: 0xf0efe6, roughness: 0.9 });
  private readonly solar = new THREE.MeshStandardMaterial({ color: 0x1d3a78, roughness: 0.3, metalness: 0.3 });
  private readonly cords: THREE.Mesh[];
  private readonly igniter = new THREE.Group();
  private flight!: FlightResult;
  private descent: CanSatDescent | null = null;
  private burnTime = 0;
  private averageThrust = 0;
  private tube = 0;
  private balance = 0;
  private lastNozzle: THREE.Vector3 | null = null;
  private lastClock = 0;
  private active = false;
  private wasFree = false;
  /** Middle of what the camera should show. */
  private readonly focus = new THREE.Vector3();

  constructor(scene: THREE.Scene, private readonly rocket: Rocket, private config: VehicleConfig, private readonly puffs: number) {
    this.root.name = 'Launch';
    this.root.visible = false;
    this.smoke = new Smoke({ puffs, life: 9, from: 0.35, to: 3, density: 0.7 });
    this.flame.mesh.rotation.z = -Math.PI / 2; // toward the ground
    this.tail.add(this.flame.mesh);
    const box = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 32), this.solar);
    box.castShadow = true;
    this.satellite.add(box);
    this.satellite.visible = false;
    const cord = new THREE.CylinderGeometry(0.006, 0.006, 1, 6).translate(0, 0.5, 0);
    this.cords = [0, 1, 2, 3].map(() => new THREE.Mesh(cord, this.cordMaterial));
    this.makeIgniter();
    this.root.add(this.igniter, this.tail, this.smoke.points, this.drogue.group, this.main.group, this.satChute.group, this.satellite, ...this.cords);
    scene.add(this.root);
  }

  setParachute(canopy: THREE.BufferGeometry, lines: THREE.BufferGeometry) {
    disposeShape(this.shape);
    this.shape = withPile(canopy, lines);
    for (const p of [this.drogue, this.main, this.satChute]) p.setShape(this.shape);
  }

  /** Prepares one flight and puts the rocket on its rail. */
  enter(config: VehicleConfig, flight: FlightResult, motor: { burnTime: number; averageThrust: number; propellantMass: number }) {
    this.active = true;
    this.config = config;
    this.flight = flight;
    this.burnTime = motor.burnTime;
    this.averageThrust = motor.averageThrust;
    this.tube = config.length - config.noseLength;
    this.balance = config.length - massProperties(config, motor.propellantMass / 2).cg;
    this.descent = flight.events.apogee === null ? null : simulateCanSat(config, flight.apogee);
    this.drogue.setDiameter(config.recovery.drogueDiameter);
    this.main.setDiameter(config.recovery.mainDiameter);
    this.satChute.setDiameter(config.recovery.payloadDiameter);
    const { diameter, height } = canSatSize(config.components.payload.mass);
    this.satellite.children[0].scale.set(diameter, height, diameter);
    this.root.visible = true;
    this.flame.mesh.position.y = nozzleContour(config).exitAt;
    this.reset();
  }

  /** Clears smoke from an earlier flight. */
  reset() {
    this.smoke.clear();
    this.flame.setThrust(0);
    this.lastNozzle = null;
    this.lastClock = 0;
  }

  leave() {
    if (!this.active) return;
    this.active = false;
    this.reset();
    this.root.visible = false;
    for (const piece of ['nose', 'forward'] as const) this.rocket.setPose(piece, null);
    this.rocket.group.position.set(0, PAD.aft, 0);
    this.rocket.group.quaternion.identity();
  }

  update(run: LaunchRun, viewer: Viewer, dt: number) {
    const time = Math.max(0, run.clock);
    this.pose(time);
    this.igniter.visible = run.igniter;
    this.exhaust(run, dt);
    this.smoke.update(dt, viewer.drawingHeight);
    this.flame.update(dt, viewer.stillness.matches);
    this.film(viewer, time, dt);
  }

  labels(run: LaunchRun): Label[] {
    if (!this.active || this.camera === 'onboard' || !run.flies) return [];
    const list: Label[] = [];
    if (run.igniter) list.push({ id: 'igniter', text: 'Igniter leads', side: 'right', position: new THREE.Vector3(0.16, 0.2, 0.2) });
    const add = (id: string, text: string, object: THREE.Object3D, lift: number, side: Label['side']) => {
      if (object.visible) list.push({ id, text, side, position: object.position.clone().setY(object.position.y + lift) });
    };
    const landed = run.clock >= this.flight.duration;
    if (!landed) {
      add('main', 'Main parachute', this.main.group, this.main.height * 0.85, 'right');
      add('drogue', 'Drogue', this.drogue.group, this.drogue.height * 0.85, 'left');
      const near = this.satellite.position.distanceTo(this.rocket.group.position) < 45;
      if (near) add('cansat', 'CanSat', this.satellite, 0, 'left');
    }
    return list;
  }

  dispose() {
    this.flame.dispose();
    this.smoke.dispose();
    for (const p of [this.drogue, this.main, this.satChute]) p.dispose();
    disposeShape(this.shape);
    this.cords[0].geometry.dispose();
    (this.satellite.children[0] as THREE.Mesh).geometry.dispose();
    this.igniter.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    this.cordMaterial.dispose();
    this.solar.dispose();
  }

  /** Two leads from inside the nozzle to a connection box on the slab. */
  private makeIgniter() {
    const lead = new THREE.MeshStandardMaterial({ color: 0xd63a2a, roughness: 0.6 });
    for (const side of [-0.006, 0.006]) {
      const path = new THREE.CatmullRomCurve3([[side, PAD.aft + 0.12, 0], [side, PAD.aft - 0.08, 0], [0.12 + side, 0.24, 0.14], [0.3, 0.13, 0.36 + side], [0.46, 0.15, 0.5 + side]]
        .map(([x, y, z]) => new THREE.Vector3(x, y, z)));
      this.igniter.add(new THREE.Mesh(new THREE.TubeGeometry(path, 40, 0.0035, 6), lead));
    }
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.09).translate(0.5, PAD.slab.height + 0.04, 0.52), new THREE.MeshStandardMaterial({ color: 0xf5c518, roughness: 0.5 }));
    box.castShadow = true;
    this.igniter.add(box);
    this.igniter.visible = false;
  }

  /** Point on or above the dirt path, `distance` metres from the pad. */
  private over(distance: number, altitude: number, side = 0) {
    const x = pathAt(distance) + side;
    // Altitude counts from the pad, so ease onto the local ground on the way down.
    const down = distance > 0 ? 1 - THREE.MathUtils.clamp(altitude / Math.max(this.flight.apogee, 1), 0, 1) : 0;
    return new THREE.Vector3(x, altitude + PAD.aft * (1 - down) + surfaceAt(x, distance) * down, distance);
  }

  /** How far a tumbling rocket has turned over, radians. */
  private tumble(time: number) {
    const { problems, events } = this.flight;
    if (events.railExit === null) return 0;
    const t = Math.max(0, time - events.railExit);
    if (problems.includes('unstable')) return 2.6 * t ** 1.4;
    // Slow or barely stable rockets sway, then settle.
    const loose = problems.includes('low-rail-speed') ? 0.3 : problems.includes('low-stability') ? 0.14 : 0;
    return loose * Math.sin(t * 5) * Math.exp(-t * 0.5);
  }

  /** Places the rocket, its nose, the parachutes and the CanSat. */
  private pose(time: number) {
    const { flight, rocket: { group } } = this;
    const { apogee, main, landing } = flight.events;
    const { altitude } = flightAt(flight, time);
    group.position.copy(this.over(driftAt(flight, time), altitude));
    group.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.tumble(apogee === null ? time : Math.min(time, apogee)));

    const since = apogee === null ? -1 : time - apogee;
    const separated = since > 0;
    const out = smooth(0, 0.9, since);
    const joint = this.config.length - JOINT;
    /** 1 once the body has opened at its middle band and the main parachute is out. */
    const apart = main === null ? 0 : smooth(0, 0.9, time - main);
    const turn = (pivot: number) => {
      // Keep the pivot still while the rocket turns about it.
      const arm = new THREE.Vector3(0, pivot, 0);
      group.position.add(arm).sub(arm.clone().applyQuaternion(group.quaternion));
    };
    if (!separated) turn(this.balance);
    else {
      group.quaternion.slerp(STANDING, smooth(0, 1.2, since));
      const swing = 0.07 * Math.exp(-Math.max(0, since - 4) * 0.02) * smooth(0, 1.5, since);
      group.quaternion.multiply(new THREE.Quaternion().setFromEuler(
        new THREE.Euler(Math.sin(since * 1.7) * swing, 0, Math.cos(since * 1.3) * swing)));
      const hung = THREE.MathUtils.lerp(this.balance, this.tube, smooth(0, 1.2, since));
      turn(THREE.MathUtils.lerp(hung, joint, apart));
    }

    // After touchdown the motor section falls over along the path and rests on two fins.
    const settled = landing === null ? 0 : smooth(0, 1.1, time - landing);
    const down = landing === null ? 0 : smooth(0.2, 2.2, time - landing);
    if (settled > 0) {
      const spanned = this.config.diameter / 2 + this.config.fins.span;
      const rest = spanned / 2; // the lower two of three fins point 60 degrees below level
      const nose = Math.asin((rest - this.config.diameter / 2) / joint);
      const along = new THREE.Vector3(0, -Math.sin(nose), Math.cos(nose));
      const over = new THREE.Vector3(0, Math.cos(nose), Math.sin(nose));
      const flat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(over, along, over.clone().cross(along)));
      const { x, z } = group.position;
      const middle = z + joint / 2;
      const tilt = groundTilt(x, middle, joint);
      group.quaternion.slerp(flat.premultiply(tilt), settled);
      // Height of that sloping plane under the tail, plus the fins it rests on.
      const uphill = (surfaceAt(x, z + joint) - surfaceAt(x, z)) / 2;
      group.position.y += (surfaceAt(x, middle) - uphill - surfaceAt(x, z) + rest + 0.02) * settled;
    }

    // Parachutes stay upright above the point where their lines meet.
    group.updateMatrixWorld(true);
    const local = (y: number) => new THREE.Vector3(0, y, 0).applyMatrix4(group.matrixWorld);
    const sleeve = local(joint + COUPLER * apart);
    const canopy = sleeve.clone().addScaledVector(UP, 0.3 + (MAIN_HARNESS - 0.3) * apart);

    // The forward section hangs beside the motor section, between the two parachutes.
    const r = this.config.diameter / 2, forwardLength = this.tube - joint;
    let forward: Pose = { at: local(joint), turn: group.quaternion.clone() };
    if (apart > 0) {
      const hang: Pose = { at: canopy.clone().add(new THREE.Vector3(0.2, -0.8, 0.2)), turn: new THREE.Quaternion().setFromUnitVectors(UP, FORWARD_HANG) };
      forward = blend(forward, hang, apart);
      forward.at.y += 0.4 * Math.sin(Math.PI * apart);
    }
    const { x: tailX, z: tailZ } = group.position;
    if (settled > 0) forward = blend(forward, lying(tailX + 0.7, tailZ + 0.7, 0.45, 0.9, forwardLength, r, r), settled);
    const front = new THREE.Vector3(0, forwardLength, 0).applyQuaternion(forward.turn).add(forward.at);

    // The nose turns over and hangs from the front of that section by its base.
    let nose: Pose = { at: front.clone(), turn: forward.turn };
    if (separated) {
      const over = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI * 0.98);
      nose = {
        at: nose.at.lerp(front.clone().add(NOSE_HANG[0].clone().lerp(NOSE_HANG[1], apart)), out),
        turn: group.quaternion.clone().slerp(over, smooth(0.25, 1.3, since)),
      };
      nose.at.y += 0.5 * Math.sin(Math.PI * out);
    }
    if (settled > 0) nose = blend(nose, lying(tailX - 0.55, tailZ + 0.95, -0.4, 0.9, this.config.noseLength, r, 0.008), settled);
    this.put('forward', apart > 0 ? forward : null);
    this.put('nose', separated ? nose : null);

    const meet = front.clone().addScaledVector(UP, HARNESS * smooth(0, 0.6, since));
    const open = (from: number | null, takes: number) => {
      const t = from === null ? -1 : (time - from) / takes;
      return t <= 0 ? 0 : Math.min(1, t) + 0.12 * Math.sin(Math.min(1, t) * Math.PI) * (t > 0.5 ? 1 : 0);
    };
    const mainOpen = open(main, 0.7);
    this.main.open(mainOpen);
    this.drogue.open(open(apogee, 0.5));
    this.main.group.position.copy(canopy);
    const aside = (this.config.recovery.mainDiameter / 2 + 0.65) * Math.SQRT1_2;
    // The drogue ends up beside the main canopy, still holding the front of the forward section.
    this.drogue.group.position.copy(meet).lerp(
      canopy.clone().add(new THREE.Vector3(aside, this.main.height * 0.4, aside)), apart);
    const lean = Math.sin(time * 1.1) * 0.05;
    this.main.group.rotation.set(lean, 0, -lean);
    this.drogue.group.rotation.set(-lean, 0, lean);
    if (down > 0) {
      // The canopy drifts past the rocket and flattens on the ground.
      const end = this.over(driftAt(flight, time) + 3.4, 0, 0.6);
      end.y = surfaceAt(end.x, end.z);
      this.main.group.position.lerp(end, down);
      const tilt = groundTilt(end.x, end.z, 1.6);
      this.main.collapse(down, tilt);
      const beside = end.clone().add(new THREE.Vector3(0.9, 0, 1.5));
      beside.y = surfaceAt(beside.x, beside.z);
      this.drogue.group.position.lerp(beside, down);
      this.drogue.collapse(down, tilt);
    }

    const taut = separated && down < 0.25;
    this.stretch(this.cords[0], front, this.drogue.group.position, taut);
    this.stretch(this.cords[1], nose.at, front, taut);
    this.stretch(this.cords[2], sleeve, canopy, taut && apart > 0);
    this.stretch(this.cords[3], forward.at, canopy, taut && apart > 0);

    // The CanSat floats down on its own, much more slowly.
    const { descent, satellite } = this;
    satellite.visible = this.satChute.group.visible = separated && !!descent;
    if (separated && descent) {
      const { samples, duration } = descent;
      const at = Math.min(since, duration);
      const i = Math.min(samples.length - 2, Math.floor((at / duration) * (samples.length - 1)));
      const a = samples[i], b = samples[i + 1];
      const height = THREE.MathUtils.lerp(a.altitude, b.altitude, THREE.MathUtils.clamp((at - a.time) / (b.time - a.time), 0, 1));
      const start = driftAt(flight, apogee!);
      satellite.position.copy(this.over(start + at * BREEZE, height, -5 * smooth(0, 5, since)));
      satellite.position.y += this.tube * (1 - smooth(0, 3, since)) + 0.05;
      satellite.rotation.y = since * 0.4;
      this.satChute.open(open(apogee! + 0.4, 0.5));
      this.satChute.group.position.copy(satellite.position).addScaledVector(UP, 0.05);
    }

    // What the cameras look at: the rocket, then the rocket with its parachutes.
    this.focus.copy(group.position).add(new THREE.Vector3(0, 0.95, 0).applyQuaternion(group.quaternion));
    this.focus.y += (0.9 * smooth(0, 1.5, since) + 1.1 * Math.min(1, mainOpen)) * (1 - down * 0.8);
  }

  /** Puts a separated section at a place in the world, or back in the rocket. */
  private put(piece: Piece, pose: Pose | null) {
    if (!pose) return this.rocket.setPose(piece, null);
    const { group } = this.rocket;
    const shift = group.worldToLocal(pose.at.clone());
    shift.y -= this.rocket.baseOf(piece);
    this.rocket.setPose(piece, { shift, turn: group.quaternion.clone().invert().multiply(pose.turn) });
  }

  private stretch(cord: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3, shown: boolean) {
    const way = to.clone().sub(from);
    const length = way.length();
    cord.visible = shown && length > 0.01;
    if (!cord.visible) return;
    cord.position.copy(from);
    cord.quaternion.setFromUnitVectors(UP, way.divideScalar(length));
    cord.scale.set(1, length, 1);
  }

  private exhaust(run: LaunchRun, dt: number) {
    const { flight, rocket: { group } } = this;
    const { clock } = run;
    const burst = flight.problems.includes('motor-burst');
    const burning = run.phase === 'flying' && !burst && clock > 0 && clock < this.burnTime
      && (flight.events.apogee === null || clock < flight.events.apogee);
    const now = flightAt(flight, clock).thrust || this.averageThrust; // tumbling and stuck rockets still burn
    this.flame.setThrust(burning ? now : 0);
    this.tail.position.copy(group.position);
    this.tail.quaternion.copy(group.quaternion);
    const nozzle = new THREE.Vector3(0, -0.2, 0).applyMatrix4(group.matrixWorld);
    if (run.phase === 'flying' && burst && this.lastClock <= 0 && clock > 0) {
      for (let i = 0; i < this.puffs * 0.3; i++) {
        this.smoke.emit(spread(0.15), PAD.aft + Math.random() * 0.4, spread(0.15), spread(1.6), Math.random() * 1.2, spread(1.6));
      }
    }
    if (burning) {
      const from = this.lastNozzle ?? nozzle;
      const travelled = from.distanceTo(nozzle);
      // Enough puffs to join up while moving fast, and a steady cloud while still slow.
      const count = Math.min(40, Math.max(travelled * (this.puffs / 260), dt * this.puffs * 0.35) + Math.random());
      const back = UP.clone().applyQuaternion(group.quaternion).multiplyScalar(-1);
      for (let i = 0; i < Math.floor(count); i++) {
        const p = from.clone().lerp(nozzle, Math.random()).addScaledVector(back, 0.3 + Math.random() * 0.4);
        const low = p.y < 1.6;
        if (low) {
          // The deflector and slab turn the exhaust sideways, mostly away from the truss.
          const a = spread(1.5);
          this.smoke.emit(p.x, Math.max(0.2, p.y), p.z, Math.cos(a) * 5, 0.3 + Math.random() * 0.5, Math.sin(a) * 5);
        } else {
          this.smoke.emit(p.x, p.y, p.z, back.x * 6 + spread(0.5), back.y * 6, back.z * 6 + spread(0.5));
        }
      }
    }
    this.lastNozzle = burning ? nozzle : null;
    this.lastClock = clock;
  }

  private film(viewer: Viewer, time: number, dt: number) {
    const { camera } = viewer;
    const { focus, rocket: { group } } = this;
    const narrow = Math.max(1, 0.85 / camera.aspect);
    const { apogee, main, landing } = this.flight.events;
    const under = apogee === null ? 0 : smooth(0, 2, time - apogee);
    const canopy = main === null ? 0 : smooth(0, 1.5, time - main);
    const down = landing === null ? 0 : smooth(0.3, 2.3, time - landing);
    camera.up.copy(UP);
    camera.fov = 42;
    camera.near = 0.05;
    if (this.camera === 'ground') {
      camera.position.copy(GROUND_CAMERA);
      const distance = camera.position.distanceTo(focus);
      // Zooms in as the rocket climbs, and leaves room for the trail and parachutes.
      const frame = (4.2 + 0.005 * distance + 2.6 * canopy * (1 - down)) * narrow;
      camera.fov = Math.min(50, THREE.MathUtils.radToDeg(2 * Math.atan(frame / 2 / distance)));
      camera.near = Math.max(0.05, distance * 0.08);
      camera.lookAt(focus);
    } else if (this.camera === 'chase') {
      // Along the shore, with land on one side and the reservoir on the other.
      const back = (1 + 0.5 * under + 0.7 * canopy - 1.05 * down) * narrow;
      camera.position.copy(focus).add(new THREE.Vector3(5, 1.1 + 0.5 * under + 1.2 * down, -1.7).multiplyScalar(back));
      camera.near = 0.2;
      camera.lookAt(focus);
    } else if (this.camera === 'onboard') {
      // On the side of the body between two fins, looking back past them at the ground.
      const out = new THREE.Vector3(Math.cos(Math.PI / 3), 0, Math.sin(Math.PI / 3));
      const local = out.clone().multiplyScalar(this.config.diameter / 2 + 0.1).setY((this.config.length - JOINT) * 0.95);
      const look = out.clone().multiplyScalar(0.42).setY(-0.6);
      camera.position.copy(local).applyMatrix4(group.matrixWorld);
      camera.up.copy(out).applyQuaternion(group.quaternion);
      camera.fov = 74;
      camera.near = 0.03;
      camera.lookAt(look.applyMatrix4(group.matrixWorld));
    } else {
      camera.near = 0.2;
      viewer.orbit(focus, dt, this.wasFree ? undefined : (7 + 3 * canopy) * narrow);
    }
    this.wasFree = this.camera === 'free';
    if (!this.wasFree) viewer.aim(focus);
    // Shadows stay on the pad for the climb, then follow the rocket down.
    const { altitude } = flightAt(this.flight, time);
    viewer.settle(focus, altitude < 25 && under === 0 ? new THREE.Vector3() : group.position);
  }
}
