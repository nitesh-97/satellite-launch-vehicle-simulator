import { AUTHOR, ISSUES, legalHtml } from '../legal';
import type { Assessment, MetricId, Rating } from '../assess';
import { BASELINE, type NoseShape } from '../config/vehicle';
import { NOSE_SHAPES, RANGES, type Design, type SliderKey } from '../design';
import type { DamCamera } from '../scene/dam';
import type { CameraName } from '../scene/launch';
import type { ViewName } from '../scene/viewer';
import { GRAVITY } from '../sim';

export type StageName = 'capacity' | 'design' | 'test' | 'assembly' | 'launch' | 'dam';
export const STAGES: StageName[] = ['capacity', 'design', 'test', 'assembly', 'launch', 'dam'];
const STAGE_NAMES: Record<StageName, string> = { capacity: 'Capacity', design: 'Design', assembly: 'Assembly', test: 'Test', launch: 'Launch', dam: 'Dam' };
const CAMERAS: [CameraName, string][] = [['ground', 'Ground'], ['chase', 'Chase'], ['onboard', 'Onboard'], ['free', 'Free']];
const DAM_CAMERAS: [DamCamera, string][] = [['dam', 'Dam'], ['cansat', 'CanSat'], ['above', 'Above']];

const mm = (m: number) => `${(Math.round(m * 1e4) / 10).toLocaleString('en')} mm`;
const whole = (n: number) => Math.round(n).toLocaleString('en');

const SLIDERS: Record<SliderKey, { label: string; format: (v: number) => string }> = {
  payload: { label: 'Payload mass', format: (v) => `${v.toFixed(2)} kg` },
  target: { label: 'Target apogee', format: (v) => `${whole(v)} m` },
  span: { label: 'Span', format: mm },
  root: { label: 'Root length', format: mm },
  tip: { label: 'Tip length', format: mm },
  sweep: { label: 'Sweep', format: mm },
  throat: { label: 'Nozzle throat', format: mm },
  core: { label: 'Grain core', format: mm },
  grain: { label: 'Grain length (each of 3)', format: mm },
  parachute: { label: 'Main parachute', format: (v) => `${v.toFixed(2)} m` },
};
const NOSES: Record<NoseShape, string> = { ogive: 'KSLV ogive', cone: 'Cone', ellipse: 'Ellipse' };
const VIEWS: [ViewName, string][] = [
  ['site', 'Site'], ['rocket', 'Rocket'], ['fins', 'Fins'], ['cutaway', 'Cutaway'], ['balance', 'Balance'],
];
const RATING: Record<Rating, string> = { good: 'Good', warn: 'Check', bad: 'Fix' };
const SENSORS = ['Accelerometer', 'Gyroscope', 'Barometer', 'GPS', 'Temperature', 'Chamber pressure (static test only)'];

const slider = (key: SliderKey) => {
  const { min, max } = RANGES[key];
  return `<label class="vslv-slider"><span>${SLIDERS[key].label}</span><output data-out="${key}"></output>
    <input type="range" data-key="${key}" min="${min}" max="${max}" step="any" /></label>`;
};
const metric = (id: string, label: string, rated = false, short = label) =>
  `<div class="vslv-metric" data-metric="${id}"><dt data-short="${short}"><span>${label}</span></dt><dd><b></b>${rated ? '<i></i>' : ''}</dd></div>`;

export interface PanelEvents {
  onDesign(change: Partial<Design>): void;
  onStage(stage: StageName): void;
  onView(view: ViewName): void;
  onSizeMotor(): void;
  onReset(): void;
  onRecentre(): void;
  onCamera(camera: CameraName): void;
  onDamCamera(camera: DamCamera): void;
}

export interface PanelState {
  design: Design;
  result: Assessment;
  stage: StageName;
  view: ViewName;
  camera: CameraName;
  /** Null once the visitor has moved the camera. */
  damCamera: DamCamera | null;
  /** The CanSat is not shown in the survey views. */
  cansat: boolean;
}

const ABOUT = `<button type="button" data-action="about">© ${AUTHOR}. Legal notice</button>`;

/** Fills the side panel and the view bar. Returns a function that shows a new state. */
export function createPanel(panel: HTMLElement, canvasArea: HTMLElement, events: PanelEvents) {
  canvasArea.insertAdjacentHTML('beforeend', `
    <header class="vslv-title" tabindex="0"><h1>KSLV</h1><p>KSLV stands for Kalam Satellite Launch Vehicle</p><p>Single-stage solid sounding rocket</p></header>
    <div class="vslv-views" role="group" aria-label="Views">
      ${VIEWS.map(([id, label]) => `<button type="button" data-view="${id}" data-for="capacity design">${label}</button>`).join('')}
      <button type="button" data-action="recentre" data-for="assembly test">Recentre view</button>
      ${CAMERAS.map(([id, label]) => `<button type="button" data-camera="${id}" data-for="launch">${label}</button>`).join('')}
      ${DAM_CAMERAS.map(([id, label]) => `<button type="button" data-dam-camera="${id}" data-for="dam">${label}</button>`).join('')}
    </div>
    <p class="vslv-notice" data-for="dam" hidden>Real dam figures, estimated bed, simulated readings. Not for judging the real dam. ${ABOUT}</p>
    <p class="vslv-notice" data-for="capacity design assembly test launch">Educational simulation. Not for designing or operating real rocket motors. ${ABOUT}</p>
    <dialog class="vslv-about" aria-labelledby="vslv-about-title">
      <h2 id="vslv-about-title">About KSLV and legal notice</h2>
      <p>Created by ${AUTHOR}. Dedicated to Dr A. P. J. Abdul Kalam.</p>
      ${legalHtml()}
      <p><a href="${ISSUES}" target="_blank" rel="noopener">Report a problem on GitHub</a></p>
      <button type="button" class="vslv-primary" data-action="close-about">Close</button>
    </dialog>`);
  const about = canvasArea.querySelector<HTMLDialogElement>('.vslv-about')!;
  // A click on the dimmed area around the dialog closes it.
  about.addEventListener('click', (e) => {
    const { left, right, top, bottom } = about.getBoundingClientRect();
    if (e.target === about && (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom)) about.close();
  });

  panel.innerHTML = `
    <nav class="vslv-stages" aria-label="Stages">
      ${STAGES.map((s) => `<button type="button" data-stage="${s}">${STAGE_NAMES[s]}</button>`).join('')}
    </nav>
    <div class="vslv-scroll">
      <section data-for="capacity">
        <h2>What should KSLV carry, and how high?</h2>
        ${slider('payload')}${slider('target')}
        <p class="vslv-hint">Moving either one sizes the motor to match. The body stays ${mm(BASELINE.diameter)} wide.</p>
        <button type="button" data-action="size" hidden></button>
        <dl>
          ${metric('apogee', 'Estimated apogee', true)}${metric('liftoff', 'Liftoff acceleration', true)}
          ${metric('impulse', 'Total impulse')}${metric('propellant', 'Propellant')}
          ${metric('thrust', 'Average thrust')}${metric('burn', 'Burn time')}${metric('mass', 'Liftoff mass')}
        </dl>
      </section>
      <h2 class="vslv-spoken" data-for="design">Shape the rocket</h2>
      <dl class="vslv-summary" data-for="design">
        ${metric('apogee', 'Apogee', true)}${metric('stability', 'Stability, in body widths', true, 'Stability')}
        ${metric('liftoff', 'Liftoff acceleration', true, 'Liftoff')}${metric('casing', 'Casing safety factor', true, 'Casing')}
        ${metric('landing', 'Landing speed', true, 'Landing')}
      </dl>
      <div class="vslv-messages" data-for="capacity design" aria-live="polite"></div>
      <section data-for="capacity">
        <button type="button" class="vslv-primary" data-stage="design">Continue to design</button>
      </section>
      <section data-for="design">
        <fieldset><legend>Fins</legend>${slider('span')}${slider('root')}${slider('tip')}${slider('sweep')}</fieldset>
        <fieldset><legend>Motor</legend>${slider('throat')}${slider('core')}${slider('grain')}</fieldset>
        <fieldset><legend>Recovery</legend>${slider('parachute')}</fieldset>
        <fieldset><legend>Nose shape</legend><div class="vslv-choice">
          ${NOSE_SHAPES.map((n) => `<label><input type="radio" name="vslv-nose" value="${n}" /><span>${NOSES[n]}</span></label>`).join('')}
        </div></fieldset>
        <details><summary>Sensors on board</summary><ul>${SENSORS.map((s) => `<li>${s}</li>`).join('')}</ul></details>
        <button type="button" class="vslv-primary" data-stage="test">Continue to static test</button>
        <button type="button" data-action="reset">Reset to standard KSLV</button>
      </section>
      <section data-for="test"></section>
      <section data-for="assembly"></section>
      <section data-for="launch"></section>
      <section data-for="dam"></section>
    </div>`;

  const root = panel.parentElement!;
  const all = <T extends HTMLElement>(selector: string) => [...root.querySelectorAll<T>(selector)];
  const sliders = all<HTMLInputElement>('[data-key]');
  const messages = panel.querySelector<HTMLElement>('.vslv-messages')!;
  const size = panel.querySelector<HTMLElement>('[data-action="size"]')!;
  const scroll = panel.querySelector<HTMLElement>('.vslv-scroll')!;
  let shownStage: StageName | null = null;

  panel.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.name === 'vslv-nose') return events.onDesign({ nose: input.value as NoseShape });
    const key = input.dataset.key as SliderKey | undefined;
    if (!key) return;
    // `step="any"` lets the thumb show sized values exactly; dragging still lands on tidy numbers.
    const { min, step } = RANGES[key];
    events.onDesign({ [key]: Number((min + Math.round((Number(input.value) - min) / step) * step).toFixed(5)) });
  });
  panel.addEventListener('keydown', (e) => {
    const key = (e.target as HTMLElement).dataset.key as SliderKey | undefined;
    const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!key || !direction) return;
    e.preventDefault();
    const { min, max, step } = RANGES[key];
    const index = (current[key] - min) / step;
    const next = direction > 0 ? Math.floor(index + 1.001) : Math.ceil(index - 1.001);
    events.onDesign({ [key]: Number(Math.min(max, Math.max(min, min + next * step)).toFixed(5)) });
  });
  let current: Design;

  root.addEventListener('click', (e) => {
    const { dataset } = (e.target as HTMLElement).closest('button') ?? { dataset: {} as DOMStringMap };
    if (dataset.view) events.onView(dataset.view as ViewName);
    if (dataset.camera) events.onCamera(dataset.camera as CameraName);
    if (dataset.damCamera) events.onDamCamera(dataset.damCamera as DamCamera);
    if (dataset.stage) events.onStage(dataset.stage as StageName);
    if (dataset.action === 'size') events.onSizeMotor();
    if (dataset.action === 'reset') events.onReset();
    if (dataset.action === 'recentre') events.onRecentre();
    if (dataset.action === 'about') { about.showModal(); about.scrollTop = 0; }
    if (dataset.action === 'close-about') about.close();
  });

  return ({ design, result, stage, view, camera, damCamera, cansat }: PanelState) => {
    current = design;
    const { motor, flight, ratings } = result;
    for (const input of sliders) {
      const key = input.dataset.key as SliderKey;
      const text = SLIDERS[key].format(design[key]);
      input.value = String(design[key]);
      input.setAttribute('aria-valuetext', text);
      panel.querySelector(`[data-out="${key}"]`)!.textContent = text;
    }
    for (const input of all<HTMLInputElement>('[name="vslv-nose"]')) input.checked = input.value === design.nose;

    const flew = flight.events.apogee !== null;
    const values: Record<string, string> = {
      apogee: flew ? `${whole(flight.apogee)} m` : 'No flight',
      liftoff: `${(flight.liftoffAcceleration / GRAVITY).toFixed(1)} g`,
      stability: `${flight.padStability.toFixed(2)}`,
      casing: motor.casingSafetyFactor.toFixed(1),
      landing: flew ? `${flight.landingSpeed.toFixed(1)} m/s` : 'No flight',
      impulse: `${whole(motor.totalImpulse)} N·s`,
      propellant: `${motor.propellantMass.toFixed(2)} kg`,
      thrust: `${whole(motor.averageThrust)} N`,
      burn: `${motor.burnTime.toFixed(2)} s`,
      mass: `${result.liftoffMass.toFixed(1)} kg`,
    };
    for (const el of all('[data-metric]')) {
      const id = el.dataset.metric!;
      el.querySelector('b')!.textContent = values[id];
      const badge = el.querySelector('i');
      if (!badge) continue;
      const rating = ratings[id as MetricId];
      badge.className = `vslv-${rating}`;
      badge.textContent = RATING[rating];
    }

    // The first stage leaves out hints that only the design stage can act on.
    const relevant = stage === 'design' ? result.messages
      : result.messages.filter((m) => m.rating === 'bad' || m.id !== 'stability');
    const html = relevant.length
      ? relevant.map((m) => `<div class="vslv-message vslv-${m.rating}"><h3>${m.title}</h3><p>${m.text}</p></div>`).join('')
      : `<div class="vslv-message vslv-good"><h3>${stage === 'design' ? 'Ready to fly' : 'On target'}</h3><p>${
        stage === 'design' ? 'Every check passes with this design.' : 'This motor reaches the target with a brisk liftoff.'}</p></div>`;
    if (messages.innerHTML !== html) messages.innerHTML = html;

    size.hidden = ratings.apogee !== 'bad';
    size.textContent = `Size the motor for ${whole(design.target)} m`;
    for (const el of all('[data-for]')) el.hidden = !el.dataset.for!.split(' ').includes(stage);
    for (const el of all('.vslv-stages [data-stage]')) {
      if (el.dataset.stage === stage) el.setAttribute('aria-current', 'step');
      else el.removeAttribute('aria-current');
    }
    for (const el of all('[data-view]')) el.setAttribute('aria-pressed', String(el.dataset.view === view));
    for (const el of all('[data-camera]')) el.setAttribute('aria-pressed', String(el.dataset.camera === camera));
    for (const el of all<HTMLButtonElement>('[data-dam-camera]')) {
      el.setAttribute('aria-pressed', String(el.dataset.damCamera === damCamera));
      if (el.dataset.damCamera === 'cansat') el.disabled = !cansat;
    }
    if (shownStage !== stage) scroll.scrollTop = 0;
    shownStage = stage;
  };
}
