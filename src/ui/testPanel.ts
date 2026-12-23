import type { Assessment } from '../assess';
import type { SliderKey } from '../design';
import { TEST_LIMITS, type StaticTest } from '../sim';
import { SAFETY_CHECKS, type TestRun } from '../testRun';
import { createChart } from './chart';

export interface TestEvents {
  onCheck(index: number, on: boolean): void;
  onArm(): void;
  onStart(): void;
  onHold(): void;
  onReplay(): void;
  onAgain(): void;
  /** Opens the Design stage at this control. */
  onFix(control: SliderKey): void;
}

const whole = (n: number) => Math.round(n).toLocaleString('en');
const megapascals = (pa: number) => `${(pa / 1e6).toFixed(2)} MPa`;
const THRUST = '#3987e5', PRESSURE = '#199e70';

/** Fills the Static test section: safety checks, live graphs, and the report. */
export function createTestPanel(section: HTMLElement, burstPressure: number, events: TestEvents) {
  const limit = burstPressure / TEST_LIMITS.casingSafetyFactor / 1e6;
  section.innerHTML = `
    <h2>Fire a motor on the ground first</h2>
    <p class="vslv-hint" data-show="checks">This comes before assembly, at a site of its own, far from the launch pad. A motor identical to the one KSLV will fly with pushes against a load cell while a sensor records the pressure inside it.</p>
    <div class="vslv-checks" role="group" aria-label="Safety checks" data-show="checks">
      ${SAFETY_CHECKS.map((text, i) => `<label><input type="checkbox" data-check="${i}" /><span>${text}</span></label>`).join('')}
    </div>
    <div class="vslv-buttons">
      <button type="button" class="vslv-primary" data-do="arm" data-show="checks">Arm the igniter</button>
      <button type="button" class="vslv-primary" data-do="start" data-show="armed">Start countdown</button>
      <button type="button" data-do="hold" data-show="countdown">Hold the countdown</button>
    </div>
    <p class="vslv-status" role="status"></p>
    <div data-report></div>
    <div class="vslv-legend"><span class="vslv-key-measured">Measured</span><span class="vslv-key-expected">Expected from your design</span></div>
    <div data-chart="thrust"></div><div data-chart="pressure"></div>
    <div data-show="done" class="vslv-buttons">
      <button type="button" class="vslv-primary" data-stage="assembly">Continue to assembly</button>
      <button type="button" data-do="replay">Replay in slow motion</button>
      <button type="button" data-do="again">Test again</button>
    </div>
    <details data-show="done"><summary>All readings</summary><table><thead><tr><th scope="col">Time, s</th><th scope="col">Thrust, N</th><th scope="col">Pressure, MPa</th></tr></thead><tbody></tbody></table></details>`;
  const get = <T extends HTMLElement>(selector: string) => section.querySelector<T>(selector)!;
  const boxes = [...section.querySelectorAll<HTMLInputElement>('[data-check]')];
  const status = get('.vslv-status');
  const report = get('[data-report]');
  const thrust = createChart(get('[data-chart="thrust"]'), { title: 'Thrust, N', color: THRUST, format: (v) => `${whole(v)} N` });
  const pressure = createChart(get('[data-chart="pressure"]'), {
    title: 'Pressure, MPa', color: PRESSURE, format: (v) => `${v.toFixed(2)} MPa`,
    limits: [{ value: limit, name: `Limit ${limit.toFixed(0)} MPa` }],
  });

  section.addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement;
    if (box.dataset.check) events.onCheck(Number(box.dataset.check), box.checked);
  });
  section.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest('button');
    const act = button?.dataset.do;
    if (button?.dataset.fix) events.onFix(button.dataset.fix as SliderKey);
    if (act === 'arm') events.onArm();
    if (act === 'start') events.onStart();
    if (act === 'hold') events.onHold();
    if (act === 'replay') events.onReplay();
    if (act === 'again') events.onAgain();
  });

  let plotted: { test: StaticTest; count: number } | null = null;
  let shownPhase = '';

  /** Draws the readings up to the current moment. */
  const draw = (run: TestRun) => {
    const { readings } = run.test;
    const live = run.phase === 'firing' || run.phase === 'done';
    let count = 0;
    if (live) while (count < readings.length && readings[count].time <= run.clock + 1e-9) count++;
    if (plotted?.test === run.test && plotted.count === count) return;
    plotted = { test: run.test, count };
    const time = readings.map((r) => r.time);
    const seen = (values: number[]) => values.map((v, i) => (i < count ? Math.max(0, v) : null));
    const top = (values: number[]) => values.reduce((a, b) => Math.max(a, b), 0) * 1.12;
    const expectedPressure = readings.map((r) => r.expectedPressure / 1e6);
    const expectedThrust = readings.map((r) => r.expectedThrust);
    thrust.set({ time, expected: expectedThrust, measured: seen(readings.map((r) => r.thrust)), top: top(expectedThrust) });
    pressure.set({
      time, expected: expectedPressure, measured: seen(readings.map((r) => r.pressure / 1e6)),
      top: Math.max(top(expectedPressure), limit * 1.25),
    });
  };

  const show = (run: TestRun, result: Assessment) => {
    const { phase, test } = run;
    for (const el of section.querySelectorAll<HTMLElement>('[data-show]')) el.hidden = el.dataset.show !== phase;
    boxes.forEach((box, i) => { box.checked = run.checked[i]; });
    get<HTMLButtonElement>('[data-do="arm"]').disabled = !run.ready;
    const text = {
      checks: run.ready ? 'All clear. The igniter can be armed.' : 'Tick each safety check to continue.',
      armed: 'Armed. The motor fires at the end of the countdown.',
      countdown: 'Counting down.',
      firing: run.speed < 1 ? 'Replaying at quarter speed.' : 'Firing.',
      done: test.passed ? 'Test finished: passed.' : 'Test finished: failed.',
    }[phase];
    if (status.textContent !== text) status.textContent = text;
    status.classList.toggle('vslv-spoken', phase === 'done'); // the report already shows it

    if (phase === 'done') {
      report.innerHTML = reportHtml(test, result);
      get('details tbody').innerHTML = test.readings.filter((_, i) => i % 10 === 0).map((r) =>
        `<tr><td>${r.time.toFixed(1)}</td><td>${whole(Math.max(0, r.thrust))}</td><td>${Math.max(0, r.pressure / 1e6).toFixed(2)}</td></tr>`).join('');
    } else report.innerHTML = '';

    if (phase !== shownPhase) {
      // Keep keyboard focus on the button that replaces the one just used.
      const lost = document.activeElement === document.body || section.contains(document.activeElement);
      if (shownPhase && lost) {
        get({ checks: '[data-check]', armed: '[data-do="start"]', countdown: '[data-do="hold"]', firing: '[data-do="hold"]', done: '[data-do="replay"]' }[phase])
          .focus({ preventScroll: true });
      }
      if (shownPhase) section.parentElement!.scrollTop = 0;
      shownPhase = phase;
    }
    draw(run);
  };

  return { show, draw, dispose() { thrust.dispose(); pressure.dispose(); } };
}

function reportHtml(test: StaticTest, result: Assessment) {
  const { measured: m, predicted: p } = test;
  const message = (rating: string, title: string, text: string, fix?: [SliderKey, string]) =>
    `<div class="vslv-message vslv-${rating}"><h3>${title}</h3><p>${text}</p>${fix ? `<button type="button" data-fix="${fix[0]}">${fix[1]}</button>` : ''}</div>`;
  const widen: [SliderKey, string] = ['throat', 'Change the nozzle throat'];
  const messages: string[] = [];
  if (test.burstAt !== null) {
    messages.push(message('bad', 'The casing failed',
      `Pressure was heading for ${megapascals(p.peakPressure)}, but the casing bursts at ${megapascals(p.peakPressure * test.casingSafetyFactor)}. The burning area is too large for this nozzle throat. Widen the throat, or shorten the grain.`, widen));
  } else if (test.failures.includes('casing')) {
    messages.push(message('bad', 'Pressure went over the limit',
      `The casing held, but it was only ${test.casingSafetyFactor.toFixed(2)} times stronger than the peak pressure. The minimum is ${TEST_LIMITS.casingSafetyFactor}. Widen the nozzle throat.`, widen));
  } else if (test.failures.includes('impulse')) {
    messages.push(message('bad', 'The motor did not match its design', 'Total impulse was more than 5% away from the expected value.', widen));
  } else {
    messages.push(message('good', 'Test passed', 'The motor performed as designed, and the casing has enough strength in reserve.'));
  }
  // The motor can pass and still be wrong for this rocket.
  for (const note of result.messages) {
    if (note.id === 'liftoff' && note.rating === 'bad') messages.push(message('bad', note.title, note.text, ['grain', 'Change the grain']));
    if (note.id === 'pressure') messages.push(message('warn', note.title, note.text, widen));
  }
  let table = '';
  if (m) {
    const row = (name: string, a: string, b: string) => `<tr><th scope="row">${name}</th><td>${a}</td><td>${b}</td></tr>`;
    const error = test.impulseError! * 100;
    const badge = (ok: boolean) => `<i class="vslv-${ok ? 'good' : 'bad'}">${ok ? 'Good' : 'Fix'}</i>`;
    table = `<dl>
        <div class="vslv-metric"><dt>Casing safety factor, at least 2</dt><dd><b>${test.casingSafetyFactor.toFixed(2)}</b>${badge(!test.failures.includes('casing'))}</dd></div>
        <div class="vslv-metric"><dt>Impulse error, within 5%</dt><dd><b>${error >= 0 ? '+' : '−'}${Math.abs(error).toFixed(1)}%</b>${badge(!test.failures.includes('impulse'))}</dd></div>
      </dl>
      <table><thead><tr><th scope="col">Result</th><th scope="col">Measured</th><th scope="col">Expected</th></tr></thead><tbody>
      ${row('Total impulse, N·s', whole(m.impulse), whole(p.impulse))}
      ${row('Average thrust, N', whole(m.averageThrust), whole(p.averageThrust))}
      ${row('Peak pressure, MPa', (m.peakPressure / 1e6).toFixed(2), (p.peakPressure / 1e6).toFixed(2))}
      ${row('Burn time, s', m.burnTime.toFixed(2), p.burnTime.toFixed(2))}
      ${row('Specific impulse, s', m.specificImpulse.toFixed(0), p.specificImpulse.toFixed(0))}
      ${row('Exhaust quality c*, m/s', whole(m.cStar), whole(p.cStar))}
      </tbody></table>`;
  }
  return `<section>${messages.join('')}${table}</section>`;
}
