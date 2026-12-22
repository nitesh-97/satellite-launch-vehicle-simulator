import type { VehicleConfig } from '../config/vehicle';
import { GRAVITY, atmosphere } from './atmosphere';

/** Drag area Cd·S of a round parachute, m². */
export function parachuteDragArea(diameter: number, dragCoefficient: number) {
  return dragCoefficient * (Math.PI / 4) * diameter ** 2;
}

/** Steady descent speed, m/s. */
export function descentSpeed(mass: number, dragArea: number, altitude = 0) {
  return Math.sqrt((2 * mass * GRAVITY) / (atmosphere(altitude).density * dragArea));
}

/** Parachute diameter for a wanted sea-level descent speed, metres. */
export function parachuteDiameter(mass: number, speed: number, dragCoefficient: number) {
  const area = (2 * mass * GRAVITY) / (atmosphere(0).density * dragCoefficient * speed ** 2);
  return Math.sqrt((4 * area) / Math.PI);
}

export interface PicosatDescent {
  samples: { time: number; altitude: number; speed: number }[];
  /** Seconds after separation. */
  duration: number;
  landingSpeed: number;
}

/** The Picosat's own descent, from separation at rest to the reservoir surface. */
export function simulatePicosat(config: VehicleConfig, separationAltitude: number, dt = 0.002): PicosatDescent {
  const { mass } = config.components.payload;
  const area = parachuteDragArea(config.recovery.payloadDiameter, config.recovery.dragCoefficient);
  let time = 0, altitude = Math.max(0, separationAltitude), speed = 0;
  const samples = [{ time, altitude, speed }];
  for (let i = 1; altitude > 0; i++) {
    const drag = 0.5 * atmosphere(altitude).density * speed ** 2 * area;
    speed += (GRAVITY - drag / mass) * dt;
    altitude = Math.max(0, altitude - speed * dt);
    time += dt;
    if (i % 25 === 0 || altitude === 0) samples.push({ time, altitude, speed });
  }
  return { samples, duration: time, landingSpeed: speed };
}
