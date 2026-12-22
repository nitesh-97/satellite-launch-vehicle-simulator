import { toVehicle, type Design } from './design';
import {
  GRAVITY, LIMITS, centreOfPressure, massProperties, rateStability, simulateFlight, simulateMotor,
  type FlightResult, type MotorResult,
} from './sim';

export type Rating = 'good' | 'warn' | 'bad';
export type MetricId = 'apogee' | 'liftoff' | 'stability' | 'casing' | 'landing';

export interface Message {
  id: string;
  rating: 'warn' | 'bad';
  title: string;
  /** What is wrong and what to change. */
  text: string;
}

export interface Assessment {
  motor: MotorResult;
  flight: FlightResult;
  liftoffMass: number;
  /** Metres from the nose tip, loaded. */
  cg: number;
  cp: number;
  ratings: Record<MetricId, Rating>;
  messages: Message[];
}

/** Runs the design and explains the result in plain words. */
export function assess(design: Design): Assessment {
  const vehicle = toVehicle(design);
  const motor = simulateMotor(vehicle);
  const flight = simulateFlight(vehicle, motor);
  const loaded = massProperties(vehicle, motor.propellantMass);
  const messages: Message[] = [];
  const say = (rating: Message['rating'], id: string, title: string, text: string) =>
    messages.push({ id, rating, title, text });
  const ratings: Assessment['ratings'] = {
    apogee: 'good', liftoff: 'good', stability: 'good', casing: 'good', landing: 'good',
  };

  const burst = flight.problems.includes('motor-burst');
  const grounded = burst || flight.problems.includes('no-liftoff');

  if (burst) {
    ratings.casing = 'bad';
    say('bad', 'burst', 'The motor casing would burst',
      'Chamber pressure passes the casing limit. Widen the nozzle throat, or shorten the grain.');
  } else if (motor.casingSafetyFactor < 2) {
    ratings.casing = 'bad';
    say('bad', 'casing', 'Chamber pressure is too high',
      `The casing is only ${motor.casingSafetyFactor.toFixed(1)} times stronger than it needs to be, and 2 is the minimum. Widen the nozzle throat.`);
  }

  // Rounded first, so a message never disagrees with the number on screen.
  const g = Math.round((flight.liftoffAcceleration / GRAVITY) * 10) / 10;
  if (g < 5) {
    ratings.liftoff = 'bad';
    say('bad', 'liftoff', g <= 0 ? 'The rocket cannot lift off' : 'Liftoff is too slow',
      `${g <= 0 ? 'Thrust is less than weight.' : `It leaves the pad at ${g.toFixed(1)} g, below the 5 g minimum, so the fins have little airflow to steer with.`} Narrow the throat, lengthen the grain, or carry less.`);
  } else if (g < 10) {
    ratings.liftoff = 'warn';
    say('warn', 'liftoff', 'Liftoff could be quicker',
      `${g.toFixed(1)} g works, but 10 g or more is the usual guideline. A longer grain or slightly narrower throat adds thrust.`);
  }
  if (!grounded && g >= 5 && flight.railExitSpeed < LIMITS.railSpeed) {
    ratings.liftoff = 'bad';
    say('bad', 'rail', 'It leaves the rail too slowly',
      `${flight.railExitSpeed.toFixed(0)} m/s is below the ${LIMITS.railSpeed} m/s the fins need. Add thrust or carry less.`);
  }

  // Judged fully loaded, when the margin is at its smallest.
  const margin = Math.round(flight.padStability * 100) / 100;
  const stability = rateStability(margin);
  if (stability === 'unstable') {
    ratings.stability = 'bad';
    say('bad', 'stability', 'The rocket is unstable',
      'The centre of pressure (CP) is ahead of the centre of gravity (CG), so it would tumble after leaving the rail. Increase the fin span.');
  } else if (stability === 'low') {
    ratings.stability = 'bad';
    say('bad', 'stability', 'Stability is too low',
      `The CP is only ${margin.toFixed(2)} body widths behind the CG. Aim for 1.5 to 2.5 by increasing the fin span.`);
  } else if (stability === 'fair') {
    ratings.stability = 'warn';
    say('warn', 'stability', 'Stability is on the low side',
      `${margin.toFixed(2)} body widths will fly, but 1.5 to 2.5 is safer. Add a little fin span.`);
  } else if (stability === 'high') {
    ratings.stability = 'warn';
    say('warn', 'stability', 'The rocket is over-stable',
      `Above 2.5 body widths, a rocket turns into the wind. Smaller fins would bring ${margin.toFixed(2)} down.`);
  }

  if (!grounded) {
    const error = flight.apogee / design.target - 1;
    if (Math.abs(error) > 0.1) ratings.apogee = 'bad';
    if (Math.abs(error) > 0.1 && stability !== 'unstable') { // tumbling explains itself
      say('bad', 'apogee', `Apogee is ${error > 0 ? 'above' : 'below'} the target`,
        `It reaches ${Math.round(flight.apogee).toLocaleString('en')} m instead of ${design.target.toLocaleString('en')} m. ${error > 0 ? 'Use less propellant: widen the core or shorten the grain.' : 'Add propellant: narrow the core or lengthen the grain.'}`);
    }
    if (flight.landingSpeed > LIMITS.landingSpeed) {
      ratings.landing = 'bad';
      say('bad', 'landing', 'It would land too hard',
        `${flight.landingSpeed.toFixed(1)} m/s is above the ${LIMITS.landingSpeed} m/s limit. Use a larger main parachute.`);
    }
    if (flight.maxMach > LIMITS.mach) {
      say('warn', 'mach', 'Beyond the model’s limit',
        `At Mach ${flight.maxMach.toFixed(2)}, drag and stability change in ways this simulator leaves out. Treat these numbers as rough.`);
    }
  } else {
    ratings.apogee = 'bad';
    ratings.landing = 'bad';
  }
  if (!motor.withinBurnRateData && !burst) {
    say('warn', 'pressure', 'Outside the burn-rate data',
      `The propellant was measured from 1 to 10.4 MPa. ${motor.peakPressure < 5e6 ? 'Narrow' : 'Widen'} the throat for a reliable result.`);
  }

  messages.sort((a, b) => Number(a.rating === 'warn') - Number(b.rating === 'warn'));
  return {
    motor, flight, ratings, messages,
    liftoffMass: loaded.mass, cg: loaded.cg, cp: centreOfPressure(vehicle),
  };
}
