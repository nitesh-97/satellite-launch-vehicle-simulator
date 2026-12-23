import { GRAVITY } from './atmosphere';
import type { FlightPhase, FlightResult } from './flight';

/** Light breeze toward the reservoir, m/s. It carries everything under a parachute, without changing the descent speed. */
export const BREEZE = 2;
/** Something floating low in the water drifts at about 3% of the wind speed. */
export const LEEWAY = 0.03;
/** Sideways speed of a rocket that tumbles, m/s. For display only. */
const VEER = 1.5;

export interface FlightState {
  altitude: number;
  speed: number;
  acceleration: number;
  thrust: number;
  phase: FlightPhase;
}

/** The flight at any time, between the recorded samples. Times outside the flight give its first or last moment. */
export function flightAt({ samples }: FlightResult, time: number): FlightState {
  let low = 0, high = samples.length - 1;
  if (time >= samples[high].time) return samples[high];
  if (time <= samples[0].time) return samples[0];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (samples[middle].time <= time) low = middle;
    else high = middle;
  }
  const a = samples[low], b = samples[high];
  const k = (time - a.time) / (b.time - a.time);
  const mix = (key: 'altitude' | 'speed' | 'acceleration' | 'thrust') => a[key] + (b[key] - a[key]) * k;
  return { altitude: mix('altitude'), speed: mix('speed'), acceleration: mix('acceleration'), thrust: mix('thrust'), phase: a.phase };
}

/** What an accelerometer on board reads, in g. It also feels its support: 1 g at rest, nothing in free fall. */
export const accelerometer = (acceleration: number) => acceleration / GRAVITY + 1;

/** Distance over the ground from the pad, metres. */
export function driftAt({ events, problems, duration }: FlightResult, time: number) {
  const t = Math.min(time, duration);
  const under = events.apogee === null ? 0 : Math.max(0, t - events.apogee);
  const tumbling = problems.includes('unstable') && events.railExit !== null ? Math.max(0, t - events.railExit) : 0;
  return under * BREEZE + tumbling * VEER;
}

/** Distance from the pad to where the CanSat lands, metres. */
export const canSatReach = (flight: FlightResult, fallTime: number) => driftAt(flight, flight.events.apogee ?? 0) + fallTime * BREEZE;

/** Received radio power, dBm: a 100 mW transmitter at 868 MHz in clear air. */
export function signalAt(distance: number) {
  const km = Math.max(distance, 10) / 1000;
  return 20 - (20 * Math.log10(km) + 20 * Math.log10(868) + 32.45);
}

/** Battery left, percent. Assumes a full battery lasts two hours. */
export const batteryAt = (secondsOn: number) => Math.max(0, 100 - (secondsOn / 7200) * 100);
