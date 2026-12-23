import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { assess } from '../src/assess';
import { LAUNCH_SITE } from '../src/config/site';
import { PAD } from '../src/config/vehicle';
import { DEFAULT_DESIGN, toVehicle, type Design } from '../src/design';
import { LAUNCH_CHECKS, LaunchRun, outcomes } from '../src/launchRun';
import { heightAt } from '../src/scene/ground';
import { LaunchScene } from '../src/scene/launch';
import { Rocket } from '../src/scene/rocket';
import { driftAt, flightAt, signalAt } from '../src/sim';

const fly = (change: Partial<Design> = {}) => {
  const result = assess({ ...DEFAULT_DESIGN, ...change });
  return { result, run: new LaunchRun(result.flight, result.motor.burnTime) };
};
/** Goes through the checks and starts the countdown. */
const start = (run: LaunchRun) => { LAUNCH_CHECKS.forEach((_, i) => run.check(i, true)); run.arm(); run.start(); };
const CASES: Record<string, Partial<Design>> = {
  'normal': {},
  'motor-burst': { throat: 0.012 },
  'unstable': { span: 0.1 },
  'low-rail-speed': { payload: 1, core: 0.092, grain: 0.08, throat: 0.03 },
  'hard-landing': { parachute: 0.8 },
  'low-stability': { span: 0.135 },
  'splash': { target: 2000, grain: 0.18, core: 0.0697, throat: 0.0233, parachute: 3 },
};

describe('outcomes', () => {
  it('reaches 1,225 m within 2% on the baseline', () => {
    expect(Math.abs(fly().result.flight.apogee / 1225 - 1)).toBeLessThan(0.02);
  });
  it.each(Object.entries(CASES))('%s can be triggered by a design', (id, change) => {
    const [first, ...rest] = outcomes(fly(change).result);
    expect([first, ...rest].map((o) => o.id)).toContain(id);
    if (id === 'normal') expect(rest).toHaveLength(0);
    else {
      expect(first.rating).not.toBe('good');
      expect([first, ...rest].find((o) => o.id === id)!.fix).toBeDefined();
    }
  });
});

describe('playback', () => {
  it('reads the flight between samples', () => {
    const { flight } = fly().result;
    const [a, b] = flight.samples.slice(100, 102);
    expect(flightAt(flight, (a.time + b.time) / 2).altitude).toBeCloseTo((a.altitude + b.altitude) / 2, 6);
    expect(flightAt(flight, flight.events.apogee!).altitude).toBeCloseTo(flight.apogee, 1);
    expect(flightAt(flight, 1e4).phase).toBe('landed');
  });

  it('passes through every state in order', () => {
    const { run } = fly();
    const seen = [run.telemetry().stage];
    start(run);
    for (let i = 0; i < 20000 && run.phase !== 'done'; i++) {
      const { stage } = run.telemetry();
      if (seen[seen.length - 1] !== stage) seen.push(stage);
      run.tick(0.02);
    }
    expect(seen).toEqual(['Safety checks', 'Countdown', 'Powered', 'Coast', 'Apogee', 'Drogue', 'Main', 'Landed']);
  });

  it('will not count down until the checks are done in order, with the igniter fitted late', () => {
    const { run } = fly();
    run.start(); expect(run.phase).toBe('checks');
    run.check(2, true); expect(run.igniter).toBe(false); // earlier checks first
    LAUNCH_CHECKS.slice(0, 3).forEach((_, i) => run.check(i, true));
    expect(run.igniter).toBe(true);
    run.arm(); expect(run.phase).toBe('checks');
    run.check(3, true); run.arm(); expect(run.phase).toBe('armed');
    run.start(); run.tick(5.1); expect([run.phase, run.igniter]).toEqual(['flying', false]);
  });

  it('offers 4x only on the way down', () => {
    const { run } = fly();
    start(run); run.tick(8);
    run.setSpeed(4); expect(run.speed).toBe(1);
    run.tick(14); run.setSpeed(4); expect(run.speed).toBe(4);
    const { clock } = run;
    run.tick(1); expect(run.clock).toBeCloseTo(clock + 4, 9);
  });

  it('shows what a real accelerometer reads', () => {
    const { run, result } = fly();
    expect(run.telemetry().accelerometer).toBe(1);
    start(run); run.tick(6);
    expect(run.telemetry().accelerometer).toBeGreaterThan(8);
    run.clock = result.flight.events.apogee! - 0.3;
    expect(run.telemetry().accelerometer).toBeCloseTo(0, 1);
    run.skip(); expect(run.telemetry().accelerometer).toBeCloseTo(1, 1);
  });

  it('holds, skips and replays', () => {
    const { run } = fly();
    start(run); run.tick(2); run.hold();
    expect([run.phase, run.ready]).toEqual(['checks', false]);
    start(run); run.tick(6); run.skip();
    expect(run.phase).toBe('done');
    expect(run.telemetry().stage).toBe('Landed');
    run.replay(); expect([run.phase, run.clock]).toEqual(['flying', 0]);
  });

  it('ends on the pad when the motor bursts', () => {
    const { run } = fly(CASES['motor-burst']);
    start(run); run.tick(5.5);
    expect(run.telemetry().stage).toBe('On the pad');
    expect(run.canSpeedUp).toBe(false);
    run.tick(3); expect(run.phase).toBe('done');
  });

  it('loses signal with distance', () => expect(signalAt(1000)).toBeLessThan(signalAt(100)));
});

describe('scene', () => {
  const vehicle = toVehicle(DEFAULT_DESIGN);
  const setUp = (change: Partial<Design> = {}) => {
    const { result } = fly(change);
    const rocket = new Rocket(toVehicle({ ...DEFAULT_DESIGN, ...change }));
    const scene = new LaunchScene(new THREE.Scene(), rocket, vehicle, 50);
    scene.enter(toVehicle({ ...DEFAULT_DESIGN, ...change }), result.flight, result.motor);
    const pose = (t: number) => { (scene as unknown as { pose(t: number): void }).pose(t); return rocket.group; };
    return { scene, rocket, pose, flight: result.flight };
  };

  it('starts exactly on the rail and follows the calculated altitude', () => {
    const { pose, flight } = setUp();
    expect(pose(0).position.distanceTo(new THREE.Vector3(0, PAD.aft, 0))).toBeLessThan(1e-9);
    for (const t of [0.1, 1, 5, 14]) expect(pose(t).position.y).toBeCloseTo(PAD.aft + flightAt(flight, t).altitude, 6);
  });

  it.each(Object.entries(CASES))('moves without jumps: %s', (_, change) => {
    const { pose, flight } = setUp(change);
    if (flight.events.apogee === null) return;
    const middle = (t: number) => new THREE.Vector3(0, 0.9, 0).applyMatrix4((pose(t).updateMatrixWorld(), pose(t).matrixWorld));
    const step = 0.02;
    let before = middle(0);
    for (let t = step; t < flight.duration + 2.4; t += step) {
      const now = middle(t);
      const moved = now.distanceTo(before);
      expect(Number.isFinite(moved)).toBe(true);
      expect(moved, `at ${t.toFixed(2)} s`).toBeLessThan(Math.abs(flightAt(flight, t).speed) * step * 1.3 + 0.2);
      before = now;
    }
  });

  it.each(['normal', 'unstable', 'low-rail-speed'])('comes to rest on the ground, clear of the pad: %s', (id) => {
    const { pose, rocket, flight } = setUp(CASES[id]);
    pose(flight.duration + 2.5).updateMatrixWorld(true);
    const distance = driftAt(flight, flight.duration);
    expect(distance).toBeGreaterThan(PAD.slab.depth);
    expect(distance).toBeLessThan(LAUNCH_SITE.shore);
    // Every point of the rocket against the ground right below it.
    let lowest = Infinity, highest = -Infinity;
    const p = new THREE.Vector3();
    rocket.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const at = o.geometry.getAttribute('position');
      for (let i = 0; i < at.count; i++) {
        p.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld);
        const above = p.y - heightAt(p.x, p.z);
        lowest = Math.min(lowest, above); highest = Math.max(highest, above);
      }
    });
    expect(lowest).toBeGreaterThan(-0.07);
    expect(lowest).toBeLessThan(0.06);
    expect(highest).toBeLessThan(0.6);
  });

  it('opens the nose at apogee and the middle only for the main parachute', () => {
    const { pose, rocket, flight } = setUp();
    const at = (name: string, t: number) => { pose(t).updateMatrixWorld(true); return rocket.group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3()).distanceTo(rocket.group.position); };
    const { apogee, main } = flight.events;
    const nose = at('Nose', 0), forward = at('Lug 2', 0);
    expect(at('Nose', apogee! - 0.1)).toBeCloseTo(nose, 6);
    expect(at('Nose', apogee! + 3)).toBeGreaterThan(nose + 0.1);
    expect(at('Lug 2', main! - 0.1)).toBeCloseTo(forward, 6);
    expect(at('Lug 2', main! + 3)).toBeGreaterThan(forward + 0.3);
  });

  it('puts the rocket back together when leaving', () => {
    const { scene, rocket, pose } = setUp();
    const home = new Rocket(vehicle).group.getObjectByName('Nose')!.position.toArray();
    pose(50);
    scene.leave();
    expect(rocket.group.position.toArray()).toEqual([0, PAD.aft, 0]);
    expect(rocket.group.quaternion.equals(new THREE.Quaternion())).toBe(true);
    expect(rocket.group.getObjectByName('Nose')!.position.toArray()).toEqual(home);
    expect(rocket.group.getObjectByName('Nose')!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
  });
});
