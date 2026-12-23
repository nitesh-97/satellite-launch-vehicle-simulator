import type { Assessment } from '../assess';
import type { SliderKey } from '../design';
import { LAUNCH_CHECKS, outcomes, type LaunchRun } from '../launchRun';
import { GRAVITY, accelerometer, flightAt, canSatReach, simulateCanSat, type FlightResult } from '../sim';
import { LAUNCH_SITE } from '../config/site';
import type { VehicleConfig } from '../config/vehicle';
import { createChart } from './chart';

export interface LaunchEvents {
  onCheck(index: number, on: boolean): void;
  onArm(): void;
  onStart(): void;
  onHold(): void;
  onSpeed(speed: 1 | 4): void;
  onSkip(): void;
  onReplay(): void;
  /** Goes back to the safety checks. */
  onAgain(): void;
  onFix(control: SliderKey): void;
}

const whole = (n: number) => (Math.round(n) || 0).toLocaleString('en').replace('-', '−');
const tenth = (n: number) => (Math.abs(n) < 0.05 ? 0 : n).toFixed(1).replace('-', '−');
const signalWord = (dBm: number) => (dBm > -75 ? 'strong' : dBm > -95 ? 'fair' : 'weak');
const TILES: [id: string, label: string][] = [
  ['altitude', 'Altitude'], ['speed', 'Speed'], ['accelerometer', 'Accelerometer'],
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
    <p class="vslv-hint" data-show="checks">KSLV stands on the shore of Hirakud Reservoir. The flight is calculated from your design. Drag the view at any time to look around.</p>
    <div class="vslv-checks" role="group" aria-label="Launch checks, in order" data-show="checks">
      ${LAUNCH_CHECKS.map((text, i) => `<label><input type="checkbox" data-check="${i}" /><span>${text}</span></label>`).join('')}
    </div>
    <div class="vslv-buttons">
      <button type="button" class="vslv-primary" data-do="arm" data-show="checks">Connect and arm the igniter</button>
      <button type="button" class="vslv-primary" data-do="start" data-show="armed">Start countdown</button>
      <button type="button" data-do="hold" data-show="armed countdown">Stop and disarm</button>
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
    <p class="vslv-hint">The accelerometer reads 1 g at rest and near 0 g while coasting, when only drag acts on it.</p>
    <details data-show="done"><summary>Flight data</summary><table><thead><tr><th scope="col">Time, s</th><th scope="col">Altitude, m</th><th scope="col">Speed, m/s</th><th scope="col">Accel., g</th></tr></thead><tbody></tbody></table></details>`;
  const get = <T extends HTMLElement>(selector: string) => section.querySelector<T>(selector)!;
  const report = get('[data-report]');
  const speedButton = get<HTMLButtonElement>('[data-do="speed"]');
  const outputs = new Map([...section.querySelectorAll<HTMLElement>('[data-out]')].map((el) => [el.dataset.out!, el]));
  const chart = (id: string, title: string, color: string, format: (v: number) => string) =>
    createChart(get(`[data-chart="${id}"]`), { title, color, format, group: 'vslv-flight' });
  const altitude = chart('altitude', 'Altitude, m', '#3987e5', (v) => `${whole(v)} m`);
  const speed = chart('speed', 'Speed, m/s', '#199e70', (v) => `${whole(v)} m/s`);
  const acceleration = chart('acceleration', 'Accelerometer, g', '#c98500', (v) => `${tenth(v)} g`);

  const boxes = [...section.querySelectorAll<HTMLInputElement>('[data-check]')];
  section.addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement;
    if (box.dataset.check) events.onCheck(Number(box.dataset.check), box.checked);
  });
  section.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest('button');
    if (button?.dataset.fix) events.onFix(button.dataset.fix as SliderKey);
    switch (button?.dataset.do) {
      case 'arm': events.onArm(); break;
      case 'start': events.onStart(); break;
      case 'again': events.onAgain(); break;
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
    put('accelerometer', `${tenth(t.accelerometer)} g`);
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
          acceleration: points.map((p) => accelerometer(p.acceleration)),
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
    for (const el of section.querySelectorAll<HTMLElement>('[data-show]')) el.hidden = !el.dataset.show!.split(' ').includes(phase);
    boxes.forEach((box, i) => {
      box.checked = run.checked[i];
      box.disabled = i > 0 && !run.checked[i - 1];
    });
    get<HTMLButtonElement>('[data-do="arm"]').disabled = !run.ready;
    if (phase === 'done') {
      report.innerHTML = reportHtml(run, result, config, target);
      const step = Math.max(1, Math.round(result.flight.duration / 50));
      let rows = '';
      for (let t = 0; run.flies && t <= result.flight.duration; t += step) {
        const s = flightAt(result.flight, t);
        rows += `<tr><td>${t}</td><td>${whole(s.altitude)}</td><td>${whole(s.speed)}</td><td>${tenth(accelerometer(s.acceleration))}</td></tr>`;
      }
      get('details tbody').innerHTML = rows;
      get('details').hidden = !run.flies;
    } else report.innerHTML = '';
    if (phase !== shownPhase) {
      // Keep keyboard focus on the control that replaces the one just used.
      if (shownPhase && (document.activeElement === document.body || section.contains(document.activeElement))) {
        get({ checks: '[data-check]', armed: '[data-do="start"]', countdown: '[data-do="hold"]', flying: '[data-do="skip"]', done: '[data-do="replay"]' }[phase])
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
  const cansat = simulateCanSat(config, flight.apogee);
  const reach = canSatReach(flight, cansat.duration);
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
    ${row('CanSat landing', `${whole(events.apogee! + cansat.duration)} s at ${cansat.landingSpeed.toFixed(1)} m/s, ${whole(reach)} m from the pad, ${reach > LAUNCH_SITE.shore ? 'on the water' : 'on the shore'}`)}
  </tbody></table></section>`;
}
