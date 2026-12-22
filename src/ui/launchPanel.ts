import type { Assessment } from '../assess';
import type { SliderKey } from '../design';
import { outcomes, type LaunchRun } from '../launchRun';
import { GRAVITY, flightAt, simulatePicosat, type FlightResult } from '../sim';
import type { VehicleConfig } from '../config/vehicle';
import { createChart } from './chart';

export interface LaunchEvents {
  onStart(): void;
  onHold(): void;
  onSpeed(speed: 1 | 4): void;
  onSkip(): void;
  onReplay(): void;
  onFix(control: SliderKey): void;
}

const whole = (n: number) => (Math.round(n) || 0).toLocaleString('en').replace('-', '−');
const tenth = (n: number) => (Math.abs(n) < 0.05 ? 0 : n).toFixed(1).replace('-', '−');
const signalWord = (dBm: number) => (dBm > -75 ? 'strong' : dBm > -95 ? 'fair' : 'weak');
const TILES: [id: string, label: string][] = [
  ['altitude', 'Altitude'], ['speed', 'Speed'], ['acceleration', 'Acceleration'],
  ['gps', 'GPS, from the pad'], ['battery', 'Battery'], ['signal', 'Signal'],
];
const POINTS = 700; // most points a graph needs at this size

/** Flight recording thinned for the graphs, keeping the moments where the flight changes. */
function trace(flight: FlightResult) {
  const { samples } = flight;
  const every = Math.max(1, Math.ceil(samples.length / POINTS));
  // The climb is short but busy, so it keeps more detail.
  const busy = (flight.events.apogee ?? 0) * 1.05;
  return samples.filter((s, i) => i % (s.time < busy ? Math.min(3, every) : every) === 0
    || i === samples.length - 1 || s.phase !== samples[i - 1].phase);
}

/** Fills the Launch section: controls, live telemetry, graphs and the flight report. */
export function createLaunchPanel(section: HTMLElement, events: LaunchEvents) {
  section.innerHTML = `
    <h2>Launch and recover KSLV</h2>
    <p class="vslv-hint" data-show="ready">The flight is calculated from your design. Drag the view at any time to look around.</p>
    <div class="vslv-buttons">
      <button type="button" class="vslv-primary" data-do="start" data-show="ready">Start countdown</button>
      <button type="button" data-do="hold" data-show="countdown">Hold the countdown</button>
      <button type="button" data-do="speed" data-show="flying" aria-pressed="false">4× speed</button>
      <button type="button" data-do="skip" data-show="flying">Skip to landing</button>
    </div>
    <div data-report></div>
    <div data-show="done" class="vslv-buttons">
      <button type="button" class="vslv-primary" data-stage="dam">Continue to the dam mission</button>
      <button type="button" data-do="replay">Replay the flight</button>
      <button type="button" data-do="again">New countdown</button>
    </div>
    <div class="vslv-telemetry">
      <p><span>Flight state</span><b role="status" data-out="stage"></b></p>
      <dl>${TILES.map(([id, label]) => `<div><dt>${label}</dt><dd data-out="${id}"></dd></div>`).join('')}</dl>
    </div>
    <div data-chart="altitude"></div><div data-chart="speed"></div><div data-chart="acceleration"></div>
    <details data-show="done"><summary>Flight data</summary><table><thead><tr><th scope="col">Time, s</th><th scope="col">Altitude, m</th><th scope="col">Speed, m/s</th><th scope="col">Accel., g</th></tr></thead><tbody></tbody></table></details>`;
  const get = <T extends HTMLElement>(selector: string) => section.querySelector<T>(selector)!;
  const report = get('[data-report]');
  const speedButton = get<HTMLButtonElement>('[data-do="speed"]');
  const outputs = new Map([...section.querySelectorAll<HTMLElement>('[data-out]')].map((el) => [el.dataset.out!, el]));
  const chart = (id: string, title: string, color: string, format: (v: number) => string) =>
    createChart(get(`[data-chart="${id}"]`), { title, color, format, group: 'vslv-flight' });
  const altitude = chart('altitude', 'Altitude, m', '#3987e5', (v) => `${whole(v)} m`);
  const speed = chart('speed', 'Speed, m/s', '#199e70', (v) => `${whole(v)} m/s`);
  const acceleration = chart('acceleration', 'Acceleration, g', '#c98500', (v) => `${tenth(v)} g`);

  section.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest('button');
    if (button?.dataset.fix) events.onFix(button.dataset.fix as SliderKey);
    switch (button?.dataset.do) {
      case 'start': case 'again': events.onStart(); break;
      case 'hold': events.onHold(); break;
      case 'speed': events.onSpeed(button.getAttribute('aria-pressed') === 'true' ? 1 : 4); break;
      case 'skip': events.onSkip(); break;
      case 'replay': events.onReplay(); break;
    }
  });

  let data: { flight: FlightResult; points: ReturnType<typeof trace>; time: number[]; columns: Record<'altitude' | 'speed' | 'acceleration', number[]> } | null = null;
  let drawn = -1;
  let shownPhase = '';

  const put = (id: string, text: string) => {
    const el = outputs.get(id)!;
    if (el.textContent !== text) el.textContent = text;
  };

  const draw = (run: LaunchRun) => {
    const t = run.telemetry();
    put('stage', t.stage);
    put('altitude', `${whole(t.altitude)} m`);
    put('speed', `${whole(t.speed)} m/s`);
    put('acceleration', `${tenth(t.acceleration / GRAVITY)} g`);
    put('gps', `${whole(t.distance)} m`);
    put('battery', `${t.battery.toFixed(0)}%`);
    put('signal', `${whole(t.signal)} dBm, ${signalWord(t.signal)}`);
    speedButton.disabled = !run.canSpeedUp;
    speedButton.setAttribute('aria-pressed', String(run.speed === 4));

    const { flight } = run;
    if (data?.flight !== flight) {
      const points = trace(flight);
      data = {
        flight, points, time: points.map((p) => p.time),
        columns: {
          altitude: points.map((p) => p.altitude), speed: points.map((p) => p.speed),
          acceleration: points.map((p) => p.acceleration / GRAVITY),
        },
      };
      drawn = -1;
    }
    for (const el of section.querySelectorAll<HTMLElement>('[data-chart]')) el.hidden = !run.flies;
    if (!run.flies) return;
    const { time, columns } = data;
    const live = run.phase === 'flying' || run.phase === 'done';
    let count = 0;
    if (live) while (count < time.length && time[count] <= run.clock) count++;
    if (count === drawn) return;
    drawn = count;
    // The time axis starts at the climb, then stretches with the flight.
    const span = Math.min(flight.duration, Math.max(flight.events.apogee! * 1.15, live ? run.clock : 0));
    for (const [plot, key] of [[altitude, 'altitude'], [speed, 'speed'], [acceleration, 'acceleration']] as const) {
      const all = columns[key];
      const top = all.reduce((a, b) => Math.max(a, b), 0), bottom = all.reduce((a, b) => Math.min(a, b), 0);
      const room = (top - bottom) * 0.1 || 1;
      plot.set({ time, measured: all.map((v, i) => (i < count ? v : null)), top: top + room, bottom: bottom < 0 ? bottom - room : 0, span });
    }
  };

  const show = (run: LaunchRun, result: Assessment, config: VehicleConfig, target: number) => {
    const { phase } = run;
    for (const el of section.querySelectorAll<HTMLElement>('[data-show]')) el.hidden = el.dataset.show !== phase;
    if (phase === 'done') {
      report.innerHTML = reportHtml(run, result, config, target);
      const step = Math.max(1, Math.round(result.flight.duration / 50));
      let rows = '';
      for (let t = 0; run.flies && t <= result.flight.duration; t += step) {
        const s = flightAt(result.flight, t);
        rows += `<tr><td>${t}</td><td>${whole(s.altitude)}</td><td>${whole(s.speed)}</td><td>${tenth(s.acceleration / GRAVITY)}</td></tr>`;
      }
      get('details tbody').innerHTML = rows;
      get('details').hidden = !run.flies;
    } else report.innerHTML = '';
    if (phase !== shownPhase) {
      // Keep keyboard focus on the control that replaces the one just used.
      if (shownPhase && (document.activeElement === document.body || section.contains(document.activeElement))) {
        get({ ready: '[data-do="start"]', countdown: '[data-do="hold"]', flying: '[data-do="skip"]', done: '[data-do="replay"]' }[phase])
          .focus({ preventScroll: true });
      }
      if (shownPhase) section.parentElement!.scrollTop = 0;
      shownPhase = phase;
    }
    draw(run);
  };

  return { show, draw, dispose() { altitude.dispose(); speed.dispose(); acceleration.dispose(); } };
}

function reportHtml(run: LaunchRun, result: Assessment, config: VehicleConfig, target: number) {
  const { flight } = result;
  const cards = outcomes(result).map((o) =>
    `<div class="vslv-message vslv-${o.rating}"><h3>${o.title}</h3><p>${o.text}</p>${o.fix ? `<button type="button" data-fix="${o.fix[0]}">${o.fix[1]}</button>` : ''}</div>`).join('');
  if (!run.flies) return `<section>${cards}</section>`;
  const row = (name: string, value: string) => `<tr><th scope="row">${name}</th><td>${value}</td></tr>`;
  const { events } = flight;
  const picosat = simulatePicosat(config, flight.apogee);
  return `<section>${cards}<table><tbody>
    ${row('Highest point', `${whole(flight.apogee)} m`)}
    ${row('Target', `${whole(target)} m`)}
    ${row('Top speed', `${whole(flight.maxSpeed)} m/s, Mach ${flight.maxMach.toFixed(2)}`)}
    ${row('Peak acceleration', `${tenth(flight.maxAcceleration / GRAVITY)} g`)}
    ${row('Rail exit speed', `${whole(flight.railExitSpeed)} m/s`)}
    ${row('Burnout', `${events.burnout!.toFixed(1)} s`)}
    ${row('Apogee and drogue', `${events.apogee!.toFixed(1)} s`)}
    ${row('Main parachute', `${events.main!.toFixed(1)} s`)}
    ${row('Landing', `${flight.duration.toFixed(1)} s at ${flight.landingSpeed.toFixed(1)} m/s`)}
    ${row('Distance from pad', `${whole(run.telemetry().distance)} m`)}
    ${row('Picosat landing', `${whole(events.apogee! + picosat.duration)} s at ${picosat.landingSpeed.toFixed(1)} m/s`)}
  </tbody></table></section>`;
}
