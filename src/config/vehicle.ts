import { KNSB, type Propellant } from './propellant';

export type ComponentId = 'nose' | 'payload' | 'drogue' | 'avionics' | 'main' | 'airframe' | 'casing' | 'nozzle';

export type NoseShape = 'ogive' | 'cone' | 'ellipse';

/** One complete KSLV design. SI units. */
export interface VehicleConfig {
  diameter: number;
  length: number;
  noseLength: number;
  noseShape: NoseShape;
  fins: {
    count: number;
    root: number;
    tip: number;
    span: number;
    sweep: number;
    thickness: number;
    /** kg/m³. Fin mass follows from size. */
    density: number;
    /** Centre of gravity, metres from the nose tip. */
    cg: number;
  };
  nozzle: { throat: number; exit: number; thrustCoefficient: number };
  motor: {
    propellant: Propellant;
    /** Hollow cylinders that burn on the core and both ends. */
    grain: { count: number; outer: number; core: number; length: number };
    /** Aft end of the propellant, metres from the nose tip. Longer grains extend forward. */
    aft: number;
    /** Chamber pressure at which the casing bursts, Pa. */
    burstPressure: number;
  };
  /** Everything except fins and propellant. `cg` is metres from the nose tip. */
  components: Record<ComponentId, { name: string; mass: number; cg: number }>;
  dragCoefficient: number;
  recovery: {
    dragCoefficient: number;
    drogueDiameter: number;
    mainDiameter: number;
    /** Altitude at which the main parachute opens, metres. */
    mainAltitude: number;
    payloadDiameter: number;
  };
  /** Distance the rail guides the rocket, metres. */
  railTravel: number;
}

/**
 * Exit diameter in throat diameters. The exhaust then leaves at about air
 * pressure at peak chamber pressure: area ratio 7.56, for KNSB with k = 1.042.
 */
const EXIT_RATIO = 2.75;
export const nozzleFor = (throat: number): VehicleConfig['nozzle'] => ({ throat, exit: throat * EXIT_RATIO, thrustCoefficient: 1.5 });

/** Launch pad layout, metres. The rocket axis is x = 0, z = 0. */
export const PAD = {
  slab: { width: 2, depth: 1.5, height: 0.12, x: -0.35 },
  /** Height of the rocket's aft end above the ground. */
  aft: 0.45,
  truss: { x: -0.6, height: 3 },
  rail: { x: -0.115, width: 0.04 },
} as const;

/** Launch lugs, as a fraction of the body tube from its aft end. */
export const LUGS = [0.1, 0.6];

/** Wall and bulkhead of the 6061 aluminium motor casing, metres. */
export const CASING = { wall: 0.004, bulkhead: 0.018, ring: 0.008 } as const;

const LENGTH = 1.9, NOSE = 0.63;

/** Where the two parachute bays open, in metres from the nose tip: the nose at apogee, the middle band for the main. */
export const JOINT = NOSE + (LENGTH - NOSE) * 0.48;

/** Outside of the CanSat, metres: ESA's 350 g can, 66 × 115 mm, scaled so that any mass has the same shape and density. */
export const canSatSize = (mass: number) => {
  const scale = Math.cbrt(mass / 0.35);
  return { diameter: 0.066 * scale, height: 0.115 * scale };
};

/** The standard 150 mm KSLV. Design assumptions, not measurements. */
export const BASELINE: VehicleConfig = {
  diameter: 0.15,
  length: LENGTH,
  noseLength: NOSE,
  noseShape: 'ogive',
  fins: { count: 3, root: 0.28, tip: 0.14, span: 0.195, sweep: 0.12, thickness: 0.006, density: 1617, cg: 1.74 },
  nozzle: nozzleFor(0.02),
  motor: {
    propellant: KNSB,
    grain: { count: 3, outer: 0.1, core: 0.075, length: 0.14 },
    aft: 1.81,
    // The cold wall alone would hold nearly twice this. The rest allows for heat and the bolted ends.
    burstPressure: 10e6,
  },
  components: {
    nose: { name: 'Nose cone', mass: 1.1, cg: 0.4 },
    payload: { name: 'CanSat', mass: 1.0, cg: 0.565 },
    drogue: { name: 'Drogue parachute', mass: 0.8, cg: 0.7 },
    avionics: { name: 'Avionics and telemetry', mass: 1.5, cg: 0.87 },
    main: { name: 'Main parachute', mass: 1.6, cg: 1.15 },
    airframe: { name: 'Airframe tubes', mass: 3.0, cg: 1.25 },
    casing: { name: 'Motor casing and bulkhead', mass: 3.2, cg: 1.6 },
    nozzle: { name: 'Nozzle', mass: 0.7, cg: 1.86 },
  },
  dragCoefficient: 0.5,
  recovery: {
    dragCoefficient: 1.5,
    drogueDiameter: 0.627,
    mainDiameter: 2.122,
    mainAltitude: 200,
    payloadDiameter: 0.737,
  },
  // Until the upper lug runs off the top of the rail. The lower lug alone cannot steer.
  railTravel: PAD.slab.height + PAD.truss.height - PAD.aft - LUGS[1] * (LENGTH - NOSE),
};
