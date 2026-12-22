/** A dam and its reservoir. Levels are metres above sea level, everything else is SI. */
export interface DamConfig {
  name: string;
  /** Lowest level the reservoir is worked at, and the full level, which is also the highest it is meant to reach. */
  low: number;
  full: number;
  /** Top of the dam, and the bottom of its deepest section. */
  top: number;
  foundation: number;
  /** Dam length without the dykes. */
  length: number;
  /** Section used for the loads. Assumed: the real one was not found in public sources. */
  baseWidth: number;
  crestWidth: number;
  /** Original storage at the full level, m³. */
  storage: number;
  /** Published storage at the full level by survey year, m³. */
  surveys: [year: number, storage: number][];
  /** Unit weights, N/m³. */
  concreteWeight: number;
  siltWeight: number;
  /** Active earth-pressure coefficient of the silt. */
  siltPressure: number;
  baseFriction: number;
  /** Share of the full triangular uplift that acts on the base. */
  uplift: number;
  /** Water level during the simulated sonar survey. */
  surveyLevel: number;
  /** Flood example, m³/s, and the most that all gates can release. */
  inflow: number;
  outflow: number;
  gates: number;
}

/**
 * Hirakud Dam on the Mahanadi, Odisha. Published figures, except the section, unit weights and friction
 * (common textbook values), the survey level and the flood example. Sources are in the README.
 */
export const HIRAKUD: DamConfig = {
  name: 'Hirakud Dam',
  low: 179.83,
  full: 192.024,
  top: 195.68,
  foundation: 195.68 - 60.96,
  length: 4800,
  baseWidth: 50,
  crestWidth: 8,
  storage: 8136e6,
  surveys: [[1957, 8136e6], [1979, 6934.26e6], [1981, 6626.41e6], [1986, 6613.76e6], [1991, 6210e6], [2000, 5896e6]],
  concreteWeight: 24e3,
  siltWeight: 9e3,
  siltPressure: 1 / 3,
  baseFriction: 0.75,
  uplift: 0.5,
  surveyLevel: 189,
  inflow: 20000,
  outflow: 16000,
  gates: 42450,
};
