# KSLV: Sounding Rocket and CanSat Simulator

**[Play it in your browser](https://nitesh-97.github.io/satellite-launch-vehicle-simulator/)**, about 2 MB

[![KSLV on its launch rail beside a steel truss](public/preview.webp)](https://nitesh-97.github.io/satellite-launch-vehicle-simulator/)

An interactive 3D simulator of KSLV, a single-stage solid-propellant sounding rocket that carries a CanSat to about 1.2 km. A CanSat is a student-built payload the shape of a drink can. It does not go to orbit.
KSLV stands for Kalam Satellite Launch Vehicle, a tribute to Dr A. P. J. Abdul Kalam. The name is symbolic: the rocket does not reach orbit.

1. **Capacity:** choose the payload and target height. The motor is sized to match.
2. **Design:** shape the fins, motor and parachute, with live results, a cutaway view and shareable designs.
3. **Static test:** fire an identical motor on a stand, with live graphs and a report.
4. **Assembly:** put the rocket together by mouse, touch or keyboard. The parachute release is tested before the loaded motor goes in last.
5. **Launch and recovery:** safety checks, countdown, flight, separation and parachutes with live telemetry. Bad designs fail in the matching way.
6. **Dam mission:** land the CanSat on Hirakud Reservoir in Odisha, India, and check its readings against the official values. Then see the reservoir's siltation, area capacity and bathymetry.

Student teams build rockets like this to put their engineering to the test. The CanSat's data shows whether the mission worked: every system has to do its job for it to come back and agree with official figures.

This simulator is for learning, not for designing real rocket motors or judging the real dam. KSLV is fictional, and the author has used creative liberty throughout. Please read the [disclaimer and legal notice](DISCLAIMER.md).

Built with TypeScript, Three.js, uPlot and Vite. The motor formulas come from [Richard Nakka's Experimental Rocketry site](https://www.nakka-rocketry.net/RD_index.html).
The rocket design, the truss and parachute models, the idea, the features and the direction are by Nitesh Kumar Kabi.

## Development

Needs Node 24.

```sh
npm install
npm run dev        # local development
npm test           # geometry, physics and mission checks
npm run build      # a complete page in dist/
npm run build:lib  # a module for another site in dist-lib/
npm run example    # serves examples/portfolio.html, which shows both; build both first
```

## Embedding

**In a frame** works with any site. Upload `dist/` and add:

```html
<iframe src="/kslv/index.html" title="KSLV sounding rocket simulator" allow="fullscreen" loading="lazy"
  style="width: 100%; height: min(720px, 85vh); border: 0"></iframe>
```

**As a module**, upload `dist-lib/` and add:

```html
<link rel="stylesheet" href="/kslv/vslv.css" />
<div id="vslv" style="height: min(720px, 85vh)"></div>
<script type="module">
  import { mountVSLV } from '/kslv/vslv.js';
  const simulator = mountVSLV(document.getElementById('vslv'), {
    assetBase: '/kslv/',    // where models/, textures/ and preview.webp are
    startStage: 'capacity', // or 'design', 'test', 'assembly', 'launch', 'dam'
    shareableUrl: false,    // true keeps the design in the page address, as ?vslv=…
  });
  // Call simulator.dispose() when the page removes it, for example in React's effect cleanup.
</script>
```

The element needs a height. Inside a longer page, the wheel scrolls the page until the visitor clicks the 3D view.
Vertical swipes on a phone also scroll the page.

## Calculations

`src/sim` takes plain data and returns plain data in SI units, with no Three.js or page access.

```ts
import { BASELINE } from './src/config/vehicle';
import { simulateFlight } from './src/sim';

const flight = simulateFlight(BASELINE);
flight.apogee;   // 1225 m
flight.problems; // [] for a normal flight
```

Known simplifications:

- Vertical flight only: no wind and no tilt.
- One drag coefficient for all speeds. Bigger fins add mass, but not drag.
- Payload, fins and propellant change the mass. Casing mass stays the same for longer grains.
- No ignition rise or pressure tail-off, and parachutes open instantly.
- The flight is calculated straight up and down. Sideways drift is added afterwards: a 2 m/s breeze after apogee, or a veer while tumbling.
- See [Hirakud Dam](#hirakud-dam) for what is published and what is estimated.
- The launch site, 230 m from the shore near the right end of the dam, is this project's choice. The breeze blows toward the water, so KSLV lands on the shore and the CanSat on the reservoir.
- Afloat, the CanSat drifts at 3% of the wind speed, about 36 m in 10 minutes, shown 30 times faster. That is a check, not a survey: the reservoir map comes from simulated boat lines, about 245 km in all.
- The mission succeeds when the CanSat's average water level is within 1 m, and its average depth within 0.3 m, of the official values. Both limits are this project's choice, and the official values are simulated: they stand in for the dam's gauge and bed survey.
- The accelerometer shows what a real one would: 1 g at rest and near 0 g while coasting. Its peak is 1 g above the peak acceleration in the report.
- The reservoir map draws heights 60 times taller than real.
- Battery and radio signal are simple estimates, not measured values.
- Static test readings are simulated: the motor calculation plus about 1% sensor noise and a small load cell error.
- A rocket that tumbles is approximated, not predicted.

## Hirakud Dam

Published figures, used as they are:

| Figure | Value |
|---|---|
| Full level, lowest working level, top of dam | 192.024 m, 179.83 m, 195.68 m above sea level |
| Spillway crest | 185.93 m |
| Storage when opened: gross, dead, live | 8,136, 2,318 and 5,818 million m³ |
| Gross storage by survey | 6,934 (1979), 6,626 (1981), 6,614 (1986), 6,210 (1991), 5,896 (2000) million m³ |
| Area at the full and lowest levels | 743 km² and 274 km² |
| Gates | 64 sluices and 34 crest gates, up to 42,450 m³/s together |
| Main dam, with dykes | 4.8 km, 25.8 km |
| Greatest height above the foundation | 60.96 m |
| Sluices | sill at 155.45 m, 3.66 × 6.20 m |
| Inflow in the September 2011 flood | 1.1 million cusecs, about 31,000 m³/s |

Estimated or assumed, because no public source was found:

- **The bed under the water.** The shoreline is real, and the bed is shaped so that storage and area at every level follow the figures above.
- **Where the silt lies.** Its total, and the split above and below the lowest working level, are published. The live storage left is 4,823 million m³. The order for removing silt rests on this estimate, so it is an example, not advice.
- **The dam's section** used for the loads: 8 m crest, 50 m base, 61 m high, with textbook weights and friction. It says nothing about the real dam's safety.
- The example flows in the forecast.
- Where the spillways stand along the dam (read from the map), the powerhouse and the towers.
- All sonar readings are simulated.

Sources: [Wikipedia](https://en.wikipedia.org/wiki/Hirakud_Dam),
[a sedimentation study](https://aatcc.peerjournals.net/geospatial-sedimentation-of-hirakud-reservoir-odisha/),
[World Bank assessment](https://documents1.worldbank.org/curated/en/217131533303994595/txt/Executive-Summary-EIA-Hirakud-DRP-AF-07312018.txt),
[OHPC](https://www.ohpc.co.in/project/projects-overview/hirakud-hydro-electric-project-burla/salient-features/dam-apurtenant-work/),
[Down To Earth on the 2011 flood](https://www.downtoearth.org.in/environment/why-hirakud-dam-failed-to-check-flood-33982).

`node tools/hirakud.mjs <cache folder>` rebuilds the reservoir grid.

## Layout and recovery

| Station from the nose tip | What is there |
|---|---|
| 0 to 0.63 m | Nose cone, with the CanSat in its base |
| 0.70 m | Drogue parachute. The nose comes off at apogee and lets it out with the CanSat. |
| 0.87 m | Avionics, closed in by a plate at each end |
| 1.16 m | Main parachute, inside the coupler |
| 1.24 m | The middle band, where the body opens at 200 m for the main parachute |
| 1.36 to 1.90 m | Motor |

- **Order:** dual deployment with the avionics between the two parachutes, as [Nakka describes](https://www.nakka-rocketry.net/RD_recovery.htm).
- **Why two parachutes:** the body lands at about 12 kg whatever the payload, because the CanSat has already left. With only the main parachute, open from 1,200 m, it would fall for 3 minutes and drift about 370 m, into the reservoir. The small drogue brings it down at 22 m/s first, so it drifts about 150 m and lands on the shore.
- **Casing:** 6061 aluminium with a 4 mm wall and a 1 mm liner. With the bulkhead and rings it weighs about 2.8 kg, and 3.2 kg is allowed with seals and fasteners. The cold wall would hold about 19 MPa; the 10 MPa limit used here allows for heat and the bolted ends, and is an assumption.
- **CanSat:** 0.1 to 1 kg. It keeps the shape and density of [ESA's 350 g can](https://www.esa.int/Education/CanSat/What_is_a_CanSat), 66 × 115 mm, so at 1 kg it is 94 × 163 mm. Its parachute is sized to land at 5 m/s.
- **Rail:** it guides KSLV for 1.9 m, until the upper lug runs off the top.

## Nozzle and nose cone

| Part | Dimension | Why |
|---|---|---|
| Nozzle throat and exit | 20 mm and 55 mm, area ratio 7.56 | The ideal exit is 55.1 mm at the peak pressure of 3.74 MPa, with k = 1.042 for KNSB. The exit follows the throat slider. |
| Nozzle inlet | 45° then 25° half angle | As on [Nakka's Kappa motor](https://www.nakka-rocketry.net/kappa.html) |
| Nozzle exit cone | 12° half angle, rounded throat | Same source |
| Nozzle fixing | two seals, a steel ring and 12 screws | Kappa also uses paired seals and 12 screws. The ring, wall sizes and throat radii are this project's choices. |
| Nose cone | tangent ogive, 630 mm long, 150 mm wide (4.2 to 1), 6 mm tip radius | [Nakka](https://www.nakka-rocketry.net/RD_nosecone.html) finds shape matters little below the speed of sound and advises more than 3 to 1 near it. KSLV reaches Mach 0.52. |
| Nose shoulder | 150 mm | [NASA](https://www.nasa.gov/sites/default/files/atoms/files/sl_video_instruction_book.pdf) asks for at least one body diameter |

## Assets

| File | Source |
|---|---|
| `truss.glb`, `parachute.glb` | Made by the author of this project |
| `ground_*.webp` | [Forest Ground 01](https://polyhaven.com/a/forrest_ground_01) by Rob Tuytel, Poly Haven (CC0) |
| `src/config/hirakud.data.ts` | Shoreline © OpenStreetMap contributors (ODbL); land heights from Terrain Tiles on AWS (SRTM) |

Everything else (body, nose cone, fins, nozzle, pad, terrain, grass, sky) is generated in code.
If a model is missing, a simple built-in shape is used instead.

© 2026 Nitesh Kumar Kabi. All rights reserved: no licence is granted for the code or models. The shoreline data stays under the ODbL.
