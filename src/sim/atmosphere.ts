export const GRAVITY = 9.81;

/** Standard atmosphere below 11 km. */
export function atmosphere(altitude: number) {
  const temperature = 288.15 - 0.0065 * Math.min(Math.max(altitude, 0), 11000);
  return {
    temperature,
    density: 1.225 * (temperature / 288.15) ** 4.256,
    soundSpeed: Math.sqrt(1.4 * 287.05 * temperature),
  };
}

/** Standard air pressure at a height above the sea, Pa. */
export const pressureAt = (altitude: number) => 101325 * (atmosphere(altitude).temperature / 288.15) ** 5.256;

/** Height above a place where the pressure is known, as a barometer works it out near the ground, metres. */
export const barometerHeight = (pressure: number, reference: number) => (287.05 * 287 / GRAVITY) * Math.log(reference / pressure);
