import * as THREE from 'three';
import { PAD, type VehicleConfig } from '../config/vehicle';
import type { LaunchRun } from '../launchRun';
import { driftAt, flightAt, massProperties, simulatePicosat, type FlightResult, type PicosatDescent } from '../sim';
import { heightAt, pathAt } from './ground';
import type { Label } from './labels';
import { Parachute, disposeShape, simpleParachute, withPile, type ParachuteShape } from './parachute';
import { Flame, Smoke, spread } from './plume';
import { nozzleContour } from './nozzle';
import type { Rocket } from './rocket';
import type { Viewer } from './viewer';

export type CameraName = 'ground' | 'chase' | 'onboard' | 'free';

const UP = new THREE.Vector3(0, 1, 0);
const HARNESS = 1.1; // body tube to the point where the lines meet, metres
const STANDING = new THREE.Quaternion();
/** Where the ground camera stands. Beside the path, looking along it. */
const GROUND_CAMERA = new THREE.Vector3(7.5, 1.9, 9);

const smooth = (from: number, to: number, value: number) => {
  const t = THREE.MathUtils.clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Turns something level to lie on the ground around a point, averaged over `reach` metres. */
function groundTilt(x: number, z: number, reach: number) {
  const across = (heightAt(x + reach / 2, z) - heightAt(x - reach / 2, z)) / reach;
  const along = (heightAt(x, z + reach / 2) - heightAt(x, z - reach / 2)) / reach;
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
  private readonly satChute = new Parachute('Picosat parachute', 0x3f86e8, this.shape);
  private readonly satellite = new THREE.Group();
  private readonly cordMaterial = new THREE.MeshStandardMaterial({ color: 0xf0efe6, roughness: 0.9 });
  private readonly solar = new THREE.MeshStandardMaterial({ color: 0x1d3a78, roughness: 0.3, metalness: 0.3 });
  private readonly cords: THREE.Mesh[];
  private flight!: FlightResult;
  private descent: PicosatDescent | null = null;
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
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.075, 0.05), this.solar);
    box.castShadow = true;
    this.satellite.add(box);
    this.satellite.visible = false;
    const cord = new THREE.CylinderGeometry(0.006, 0.006, 1, 6).translate(0, 0.5, 0);
    this.cords = [0, 1, 2].map(() => new THREE.Mesh(cord, this.cordMaterial));
    this.root.add(this.tail, this.smoke.points, this.drogue.group, this.main.group, this.satChute.group, this.satellite, ...this.cords);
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
    this.descent = flight.events.apogee === null ? null : simulatePicosat(config, flight.apogee);
    this.drogue.setDiameter(config.recovery.drogueDiameter);
    this.main.setDiameter(config.recovery.mainDiameter);
    this.satChute.setDiameter(config.recovery.payloadDiameter);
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
    this.rocket.setOffset('nose', new THREE.Vector3());
    this.rocket.group.position.set(0, PAD.aft, 0);
    this.rocket.group.quaternion.identity();
  }

  update(run: LaunchRun, viewer: Viewer, dt: number) {
    const time = Math.max(0, run.clock);
    this.pose(time);
    this.exhaust(run, dt);
    this.smoke.update(dt, viewer.drawingHeight);
    this.flame.update(dt, viewer.stillness.matches);
    this.film(viewer, time, dt);
  }

  labels(run: LaunchRun): Label[] {
    if (!this.active || this.camera === 'onboard' || !run.flies) return [];
    const list: Label[] = [];
    const add = (id: string, text: string, object: THREE.Object3D, lift: number, side: Label['side']) => {
      if (object.visible) list.push({ id, text, side, position: object.position.clone().setY(object.position.y + lift) });
    };
    const landed = run.clock >= this.flight.duration;
    if (!landed) {
      add('main', 'Main parachute', this.main.group, this.main.height * 0.85, 'right');
      add('drogue', 'Drogue', this.drogue.group, this.drogue.height * 0.85, 'left');
      const near = this.satellite.position.distanceTo(this.rocket.group.position) < 45;
      if (near) add('picosat', 'Picosat', this.satellite, 0, 'left');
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
    this.cordMaterial.dispose();
    this.solar.dispose();
  }

  /** Point on or above the dirt path, `distance` metres from the pad. */
  private over(distance: number, altitude: number, side = 0) {
    const x = pathAt(distance) + side;
    // Altitude counts from the pad, so ease onto the local ground on the way down.
    const down = distance > 0 ? 1 - THREE.MathUtils.clamp(altitude / Math.max(this.flight.apogee, 1), 0, 1) : 0;
    return new THREE.Vector3(x, altitude + PAD.aft * (1 - down) + heightAt(x, distance) * down, distance);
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

  /** Places the rocket, its nose, the parachutes and the Picosat. */
  private pose(time: number) {
    const { flight, rocket: { group } } = this;
    const { apogee, main, landing } = flight.events;
    const { altitude } = flightAt(flight, time);
    group.position.copy(this.over(driftAt(flight, time), altitude));
    group.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.tumble(apogee === null ? time : Math.min(time, apogee)));

    const since = apogee === null ? -1 : time - apogee;
    const separated = since > 0;
    const out = smooth(0, 0.9, since);
    this.rocket.setOffset('nose', new THREE.Vector3(0.36 * out, -0.15 * out + 0.5 * Math.sin(Math.PI * out), 0.2 * out));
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
      turn(THREE.MathUtils.lerp(this.balance, this.tube, smooth(0, 1.2, since)));
    }

    // After touchdown the body falls over along the path and rests on two fins.
    const settled = landing === null ? 0 : smooth(0, 1.1, time - landing);
    const down = landing === null ? 0 : smooth(0.2, 2.2, time - landing);
    if (settled > 0) {
      const spanned = this.config.diameter / 2 + this.config.fins.span;
      const rest = spanned / 2; // the lower two of three fins point 60 degrees below level
      const nose = Math.asin((rest - this.config.diameter / 2) / this.tube);
      const along = new THREE.Vector3(0, -Math.sin(nose), Math.cos(nose));
      const over = new THREE.Vector3(0, Math.cos(nose), Math.sin(nose));
      const lying = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(over, along, over.clone().cross(along)));
      const { x, z } = group.position;
      const middle = z + this.tube / 2;
      const tilt = groundTilt(x, middle, this.tube);
      group.quaternion.slerp(lying.premultiply(tilt), settled);
      // Height of that sloping plane under the tail, plus the fins it rests on.
      const uphill = (heightAt(x, z + this.tube) - heightAt(x, z)) / 2;
      group.position.y += (heightAt(x, middle) - uphill - heightAt(x, z) + rest + 0.02) * settled;
      this.rocket.setOffset('nose', new THREE.Vector3(
        THREE.MathUtils.lerp(0.36, -0.03, settled), THREE.MathUtils.lerp(-0.15, -0.3, settled), THREE.MathUtils.lerp(0.2, -0.55, settled)));
    }

    // Parachutes stay upright above the point where their lines meet.
    group.updateMatrixWorld(true);
    const top = new THREE.Vector3(0, this.tube, 0).applyMatrix4(group.matrixWorld);
    const meet = top.clone().addScaledVector(UP, HARNESS * smooth(0, 0.6, since));
    const open = (from: number | null, takes: number) => {
      const t = from === null ? -1 : (time - from) / takes;
      return t <= 0 ? 0 : Math.min(1, t) + 0.12 * Math.sin(Math.min(1, t) * Math.PI) * (t > 0.5 ? 1 : 0);
    };
    const mainOpen = open(main, 0.7);
    this.main.open(mainOpen);
    this.drogue.open(open(apogee, 0.5));
    this.main.group.position.copy(meet);
    this.drogue.group.position.copy(meet);
    if (mainOpen > 0) this.drogue.group.position.y += (this.main.height + 0.5) * Math.min(1, mainOpen);
    const lean = Math.sin(time * 1.1) * 0.05;
    this.main.group.rotation.set(lean, 0, -lean);
    this.drogue.group.rotation.set(-lean, 0, lean);
    if (down > 0) {
      // The canopy drifts past the rocket and flattens on the ground.
      const end = this.over(driftAt(flight, time) + 3.4, 0, 0.6);
      end.y = heightAt(end.x, end.z) + 0.04;
      this.main.group.position.lerp(end, down);
      const tilt = groundTilt(end.x, end.z, 1.6);
      this.main.collapse(down, tilt);
      this.drogue.group.position.lerp(end.clone().add(new THREE.Vector3(0.9, 0, 1.5)), down);
      this.drogue.collapse(down, tilt);
    }

    const tip = new THREE.Vector3(...this.noseTip()).applyMatrix4(group.matrixWorld);
    const taut = separated && down < 0.25;
    this.stretch(this.cords[0], top, meet, taut);
    this.stretch(this.cords[1], tip, meet, taut);
    this.stretch(this.cords[2], meet, this.drogue.group.position, taut && mainOpen > 0);

    // The Picosat floats down on its own, much more slowly.
    const { descent, satellite } = this;
    satellite.visible = this.satChute.group.visible = separated && !!descent;
    if (separated && descent) {
      const { samples, duration } = descent;
      const at = Math.min(since, duration);
      const i = Math.min(samples.length - 2, Math.floor((at / duration) * (samples.length - 1)));
      const a = samples[i], b = samples[i + 1];
      const height = THREE.MathUtils.lerp(a.altitude, b.altitude, THREE.MathUtils.clamp((at - a.time) / (b.time - a.time), 0, 1));
      const start = driftAt(flight, apogee!);
      satellite.position.copy(this.over(start + at * 0.5, height, -5 * smooth(0, 5, since)));
      satellite.position.y += this.tube * (1 - smooth(0, 3, since)) + 0.05;
      satellite.rotation.y = since * 0.4;
      this.satChute.open(open(apogee! + 0.4, 0.5));
      this.satChute.group.position.copy(satellite.position).addScaledVector(UP, 0.05);
    }

    // What the cameras look at: the rocket, then the rocket with its parachutes.
    this.focus.copy(group.position).add(new THREE.Vector3(0, 0.95, 0).applyQuaternion(group.quaternion));
    this.focus.y += (0.9 * smooth(0, 1.5, since) + 1.1 * Math.min(1, mainOpen)) * (1 - down * 0.8);
  }

  private noseTip(): [number, number, number] {
    const nose = this.rocket.offsetOf('nose');
    return [nose.x, this.config.length + nose.y, nose.z];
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
      const back = (1 + 0.5 * under + 0.7 * canopy - 1.05 * down) * narrow;
      camera.position.copy(focus).add(new THREE.Vector3(2.6, 1.1 + 0.5 * under + 1.2 * down, 4.6).multiplyScalar(back));
      camera.near = 0.2;
      camera.lookAt(focus);
    } else if (this.camera === 'onboard') {
      // On the side of the body between two fins, looking back past them at the ground.
      const out = new THREE.Vector3(Math.cos(Math.PI / 3), 0, Math.sin(Math.PI / 3));
      const local = out.clone().multiplyScalar(this.config.diameter / 2 + 0.1).setY(this.tube * 0.82);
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
