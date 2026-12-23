import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ORDER, SEQUENCE, STEPS, balance, fittedParts, isPart, partsOf } from '../src/assembly';
import { BASELINE } from '../src/config/vehicle';
import { DEFAULT_DESIGN, toVehicle } from '../src/design';
import { Rocket, partOf } from '../src/scene/rocket';
import { massProperties, simulateMotor } from '../src/sim';

describe('assembly', () => {
  it.each([DEFAULT_DESIGN, { ...DEFAULT_DESIGN, payload: 0.3, span: 0.26, core: 0.05, grain: 0.18 }])(
    'ends at the mass and balance used in flight', (design) => {
      const vehicle = toVehicle(design), motor = simulateMotor(vehicle);
      const built = balance(fittedParts(partsOf(vehicle, motor), STEPS));
      const flown = massProperties(vehicle, motor.propellantMass);
      expect(built.mass).toBeCloseTo(flown.mass, 9);
      expect(built.cg).toBeCloseTo(flown.cg, 9);
    });

  it('gets heavier with every part', () => {
    const parts = partsOf(BASELINE, simulateMotor(BASELINE));
    const masses = [...SEQUENCE.keys(), STEPS].map((n) => balance(fittedParts(parts, n)).mass);
    expect(masses[0]).toBe(BASELINE.components.airframe.mass);
    SEQUENCE.forEach((step, i) => {
      if (isPart(step)) expect(masses[i + 1]).toBeGreaterThan(masses[i]);
      else expect(masses[i + 1]).toBe(masses[i]);
    });
  });

  it('tests the parachute release with no motor in the rocket, and loads the motor last', () => {
    expect(ORDER.at(-1)).toBe('motor');
    expect(SEQUENCE.indexOf('release')).toBeLessThan(SEQUENCE.indexOf('motor'));
    for (const part of ['avionics', 'main', 'drogue', 'nose'] as const) expect(SEQUENCE.indexOf(part)).toBeLessThan(SEQUENCE.indexOf('release'));
    expect(SEQUENCE.at(-1)).toBe('rail');
  });

  it('assigns every mesh to a part', () => {
    const rocket = new Rocket(BASELINE);
    rocket.setCutaway(true);
    for (const parent of [rocket.group, rocket.group.getObjectByName('Internals')!]) {
      for (const child of parent.children) if (child.name !== 'Internals') expect(partOf(child.name), child.name).toBeDefined();
    }
    for (const part of ORDER) expect(rocket.meshesOf(part).length, part).toBeGreaterThan(0);
  });

  it('moves one part, keeps it through a design change, and puts it back exactly', () => {
    const rocket = new Rocket(BASELINE);
    rocket.setCutaway(true);
    const at = () => rocket.meshesOf('motor').map((m) => m.position.toArray());
    const body = () => rocket.group.getObjectByName('Body')!.position.toArray();
    const home = at(), bodyHome = body();
    rocket.setOffset('motor', new THREE.Vector3(-0.4, 0.1, 0.2));
    rocket.update(BASELINE);
    at().forEach((p, i) => p.forEach((v, k) => expect(v).toBeCloseTo(home[i][k] + [-0.4, 0.1, 0.2][k], 9)));
    expect(body()).toEqual(bodyHome);
    rocket.setOffset('motor', new THREE.Vector3());
    expect(at()).toEqual(home);
  });

  it('rebuilds the ghost without piling up copies', () => {
    const rocket = new Rocket(BASELINE);
    rocket.setCutaway(true);
    rocket.setGhost(['motor']);
    const count = rocket.ghost.children.length;
    expect(count).toBe(rocket.meshesOf('motor').length);
    for (let i = 0; i < 4; i++) rocket.update(BASELINE);
    expect(rocket.ghost.children).toHaveLength(count);
    rocket.setGhost([]);
    expect(rocket.ghost.children).toHaveLength(0);
  });
});
