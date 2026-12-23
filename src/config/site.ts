/** The launch site on the shore of Hirakud Reservoir, near the right end of the dam. Chosen for this simulator. */
export const LAUNCH_SITE = {
  /** Metres upstream of the dam, and along it. */
  u: 600, x: 2800,
  /** Way the breeze blows, degrees from upstream toward +x. */
  heading: 285,
  /** Metres from the pad to the water, downwind. */
  shore: 230,
  /** Height of the pad above the water, metres. */
  above: 6.6,
} as const;

/** A point downwind of the pad, in the dam's coordinates. */
export function downwind(distance: number) {
  const a = (LAUNCH_SITE.heading * Math.PI) / 180;
  return { u: LAUNCH_SITE.u + Math.cos(a) * distance, x: LAUNCH_SITE.x + Math.sin(a) * distance };
}
