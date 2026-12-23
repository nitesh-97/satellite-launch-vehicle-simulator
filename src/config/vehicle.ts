import { KNSB, type Propellant } from './propellant';

export type ComponentId = 'nose' | 'payload' | 'avionics' | 'recovery' | 'airframe' | 'casing' | 'nozzle';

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
  /** Distance travelled before the rocket leaves the rail, metres. */
  railTravel: number;
}

/**
 * Exit diameter in throat diameters. The exhaust then leaves at about air
 * pressure at peak chamber pressure: area ratio 7.56, for KNSB with k = 1.042.
 */
const EXIT_RATIO = 2.75;
export const nozzleFor = (throat: number): VehicleConfig['nozzle'] => ({ throat, exit: throat * EXIT_RATIO, thrustCoefficient: 1.5 });

/** The standard 150 mm KSLV. Design assumptions, not measurements. */
export const BASELINE: VehicleConfig = {
  diameter: 0.15,
  length: 1.9,
  noseLength: 0.63,
  noseShape: 'ogive',
  fins: { count: 3, root: 0.28, tip: 0.14, span: 0.18, sweep: 0.12, thickness: 0.006, density: 1617, cg: 1.74 },
  nozzle: nozzleFor(0.02),
  motor: {
    propellant: KNSB,
    grain: { count: 3, outer: 0.1, core: 0.075, length: 0.14 },
    aft: 1.81,
    burstPressure: 10e6,
  },
  components: {
    nose: { name: 'Nose cone', mass: 1.1, cg: 0.4 },
    payload: { name: 'Picosat and carrier', mass: 1.0, cg: 0.5 },
    avionics: { name: 'Avionics and telemetry', mass: 1.5, cg: 0.72 },
    recovery: { name: 'Recovery bay', mass: 2.4, cg: 0.95 },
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
  railTravel: 2.5,
};

/** Launch pad layout, metres. The rocket axis is x = 0, z = 0. */
export const PAD = {
  slab: { width: 2, depth: 1.5, height: 0.12, x: -0.35 },
  /** Height of the rocket's aft end above the ground. */
  aft: 0.45,
  truss: { x: -0.6, height: 3 },
  rail: { x: -0.115, width: 0.04 },
} as const;
