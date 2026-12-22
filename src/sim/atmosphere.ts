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
