/** Solid propellant properties used by the motor model. SI units unless noted. */
export interface Propellant {
  name: string;
  /** kg/m³, as cast. */
  density: number;
  /** Saint Robert's law, r = a·Pⁿ, with r in mm/s and P in MPa. */
  burnRate: { a: number; n: number; minPressure: number; maxPressure: number };
  /** Delivered characteristic velocity, m/s. */
  cStar: number;
}

/**
 * KNSB (sorbitol-based). Ideal density and burn-rate fit:
 * https://www.nakka-rocketry.net/sorb.html (the fit covers 1 to 10.4 MPa).
 * c* follows from Isp 125 s and Cf 1.5: c* = Isp·g / Cf.
 */
export const KNSB: Propellant = {
  name: 'KNSB',
  density: 1841 * 0.95,
  burnRate: { a: 5.13, n: 0.222, minPressure: 1e6, maxPressure: 10.4e6 },
  cStar: 818,
};
