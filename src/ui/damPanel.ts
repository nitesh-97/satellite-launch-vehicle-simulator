import type { DamConfig } from '../config/dam';
import { LAUNCH_SITE } from '../config/site';
import { DRIFT, type DataCheck, type MissionRun } from '../missionRun';
import { DEPTH_BAND, DEPTH_COLORS, SILT_BAND, SILT_COLORS, STRETCH } from '../scene/dam';
import {
  DAM_LIMITS, crossSection, damLoads, forecastLevels, siltAtDam, siltedCurve, storageAt, surfaceAreaAt, surveyZones, surveyedVolume,
  type Priority, type Survey,
} from '../sim';
import { createChart } from './chart';

export type DamTab = 'silt' | 'capacity' | 'depth';
const TABS: [DamTab, string][] = [['silt', 'Siltation'], ['capacity', 'Area capacity'], ['depth', 'Bathymetry']];
export const FORECAST_DAYS = 14;

/** What the visitor has set in the three views. */
export interface DamSettings {
  tab: DamTab;
  level: number;
  /** Year of the simulated survey, within the published ones. */
  year: number;
  original: boolean;
  inflow: number;
  outflow: number;
  day: number;
  /** Takes the surveyed silt off the storage in the forecast. */
  silted: boolean;
  section: number;
}
type SliderId = 'level' | 'year' | 'inflow' | 'outflow' | 'day' | 'section';

export interface DamEvents {
  onStart(): void;
  onCombine(): void;
  onAgain(): void;
  onSettings(change: Partial<DamSettings>): void;
}

const whole = (n: number) => Math.round(n).toLocaleString('en');
const millions = (m3: number) => whole(m3 / 1e6);
const million = (m3: number) => `${millions(m3)} million m³`;
const metres = (m: number) => `${m.toFixed(1)} m`;
const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
const flow = (v: number) => `${whole(v)} m³/s`;
const WORD: Record<Priority, string> = { high: 'High', medium: 'Medium', low: 'Low' };
const RATE: Record<Priority, string> = { high: 'bad', medium: 'warn', low: 'good' };

const SLIDERS: Record<SliderId, { label: string; min: number; max: number; step: number; format: (v: number) => string }> = {
  level: { label: 'Water level above the sea', min: 178, max: 195.5, step: 0.5, format: metres },
  year: { label: 'Survey year', min: 1957, max: 2000, step: 1, format: String },
  inflow: { label: 'Inflow', min: 0, max: 70000, step: 500, format: flow },
  outflow: { label: 'Outflow', min: 0, max: 42000, step: 500, format: flow },
  day: { label: 'Show day', min: 0, max: FORECAST_DAYS, step: 1, format: (v) => `Day ${v}` },
  section: { label: 'Distance from the dam', min: 500, max: 42000, step: 500, format: km },
};
const slider = (id: SliderId) => {
  const { label, min, max, step } = SLIDERS[id];
  return `<label class="vslv-slider"><span>${label}</span><output data-dam-out="${id}"></output>
    <input type="range" data-dam="${id}" min="${min}" max="${max}" step="${step}" /></label>`;
};
const legend = (title: string, colors: string[], band: number) => `<div class="vslv-scale"><p>${title}</p>
  <ol>${colors.map((c, i) => `<li><i style="background:${c}"></i>${i * band}</li>`).join('')}</ol></div>`;
const row = (name: string, value: string) => `<tr><th scope="row">${name}</th><td>${value}</td></tr>`;
const message = (rating: string, title: string, text: string) =>
  `<div class="vslv-message vslv-${rating}"><h3>${title}</h3><p>${text}</p></div>`;
const badge = (p: Priority) => `<b class="vslv-tag vslv-${RATE[p]}">${WORD[p]}</b>`;
const STRETCHED = `The map is 58 km wide, with heights drawn ${STRETCH} times taller than real. The shoreline is real; the bed is an estimate that matches the published storage.`;

/** The forecast behind both the graph and the water in the 3D view. */
export function forecast(survey: Survey, s: DamSettings) {
  return forecastLevels(survey.dam, s.level, s.inflow, s.outflow, FORECAST_DAYS, s.silted ? siltedCurve(survey) : undefined);
}

/** Fills the Dam section: the CanSat's mission and data check, then three views of one boat survey. */
export function createDamPanel(section: HTMLElement, dam: DamConfig, events: DamEvents) {
  section.innerHTML = `
    <h2>Check the CanSat at ${dam.name}</h2>
    <p class="vslv-hint">On the Mahanadi in Odisha, India. Opened in 1957, it is 4.8 km long, or 25.8 km with its dykes.</p>
    <div data-mission>
      <p class="vslv-hint" data-phase="ready"><span data-out="reach"></span> The dam's levels, storage and gates are published figures. The flight and every reading here are simulated.</p>
      <div data-blocked></div>
      <div class="vslv-buttons">
        <button type="button" class="vslv-primary" data-do="land" data-phase="ready">Land the CanSat</button>
        <button type="button" data-do="combine" data-phase="ready descending drifting">Skip to the reservoir data</button>
      </div>
      <div data-verdict data-phase="surveyed"></div>
      <table class="vslv-zones" data-phase="surveyed"><thead><tr><th scope="col">Average, m</th><th scope="col">CanSat</th><th scope="col">Official</th><th scope="col">Apart</th></tr></thead><tbody data-check-table></tbody></table>
      <p class="vslv-hint" data-phase="surveyed" data-check-note></p>
      <p class="vslv-hint" data-phase="surveyed">One CanSat cannot map a reservoir: this track is only ${whole(DRIFT.seconds * DRIFT.speed)} m long. The next views use a simulated boat survey of about 245 km.</p>
      <div class="vslv-buttons" data-phase="surveyed"><button type="button" class="vslv-primary" data-do="combine">See the reservoir data</button></div>
      <div class="vslv-telemetry">
        <p><span>Mission</span><b role="status" data-out="stage"></b></p>
        <dl>${[['height', 'Height above water'], ['depth', 'Water depth'], ['echo', 'Echo time'], ['bed', 'Bed above the sea'], ['count', 'Readings'], ['drift', 'Drifted']]
    .map(([id, label]) => `<div><dt>${label}</dt><dd data-out="${id}"></dd></div>`).join('')}</dl>
      </div>
      <div data-chart="track" data-phase="drifting surveyed"></div>
      <p class="vslv-hint" data-phase="drifting surveyed">Depth is the speed of sound in water, 1,482 m/s, times the echo time, divided by two. The small humps on the bed are invented.</p>
    </div>
    <div data-results>
      <div class="vslv-tabs" role="group" aria-label="Survey views">
        ${TABS.map(([id, label]) => `<button type="button" data-tab="${id}">${label}</button>`).join('')}
      </div>
      <div data-view-of="silt">
        ${slider('year')}${slider('level')}
        <div class="vslv-choice" role="group" aria-label="Bed shown">
          <label><input type="radio" name="vslv-bed" value="current" /><span>Bed with silt</span></label>
          <label><input type="radio" name="vslv-bed" value="original" /><span>Original bed</span></label>
        </div>
        ${legend('Silt thickness, m', SILT_COLORS, SILT_BAND)}
        <div data-loads aria-live="polite"></div>
        <table><tbody data-silt></tbody></table>
        <h3>Published surveys</h3>
        <table class="vslv-zones"><thead><tr><th scope="col">Year</th><th scope="col">Storage, million m³</th><th scope="col">Lost</th></tr></thead><tbody>${dam.surveys.map(([year, storage]) =>
    `<tr><th scope="row">${year}</th><td>${millions(storage)}</td><td>${((1 - storage / dam.storage) * 100).toFixed(1)}%</td></tr>`).join('')}</tbody></table>
        <h3>Where to remove silt first, in this estimate</h3>
        <table class="vslv-zones"><thead><tr><th scope="col">Zone</th><th scope="col">Silt, million m³</th><th scope="col">Priority</th></tr></thead><tbody data-removal></tbody></table>
        <p class="vslv-hint">How much silt there is comes from published surveys, but where it lies is our estimate. A real plan needs a measured survey. High priority means 4 m of silt or more on average; medium means 2.5 m. Between published surveys, silt grows in a straight line. ${STRETCHED}</p>
      </div>
      <div data-view-of="capacity">
        ${slider('level')}${slider('inflow')}${slider('outflow')}
        <p class="vslv-hint">In the September 2011 flood, inflow reached about 31,000 m³/s. All gates together can release ${whole(dam.gates)} m³/s.</p>
        <div data-flood aria-live="polite"></div>
        <div data-chart="forecast"></div>
        ${slider('day')}
        <label class="vslv-check"><input type="checkbox" data-silted /><span>Subtract the surveyed silt</span></label>
        <table><tbody data-capacity></tbody></table>
        <div data-chart="storage"></div>
        <details><summary>Forecast by day</summary><table><thead><tr><th scope="col">Day</th><th scope="col">Level, m</th><th scope="col">Stored, million m³</th></tr></thead><tbody data-days></tbody></table></details>
        <p class="vslv-hint">${STRETCHED}</p>
      </div>
      <div data-view-of="depth">
        ${legend(`Water depth, m, with a line every 2.5 m`, DEPTH_COLORS, DEPTH_BAND)}
        ${slider('level')}
        <h3>Cross-section</h3>
        ${slider('section')}
        <div data-chart="section"></div>
        <div class="vslv-legend"><span class="vslv-key-bed">Bed with silt</span><span class="vslv-key-expected">Original bed</span></div>
        <table><tbody data-section></tbody></table>
        <h3>Where to restore depth first, in this estimate</h3>
        <table class="vslv-zones"><thead><tr><th scope="col">Zone</th><th scope="col">Depth lost</th><th scope="col">Priority</th></tr></thead><tbody data-maintenance></tbody></table>
        <p class="vslv-hint">Average depth when the reservoir is full. High priority has lost 30% of it or more; medium has lost 20%. ${STRETCHED}</p>
      </div>
      <button type="button" data-do="again">Fly the mission again</button>
      <a class="vslv-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">Shoreline © OpenStreetMap contributors</a>
    </div>`;
  const get = <T extends HTMLElement>(selector: string) => section.querySelector<T>(selector)!;
  const all = <T extends HTMLElement>(selector: string) => [...section.querySelectorAll<T>(selector)];
  const put = (selector: string, html: string) => {
    const el = get(selector);
    if (el.dataset.shown === html) return;
    el.dataset.shown = html;
    el.innerHTML = html;
  };
  const text = (id: string, value: string) => {
    const el = get(`[data-out="${id}"]`);
    if (el.textContent !== value) el.textContent = value;
  };

  const track = createChart(get('[data-chart="track"]'), {
    title: 'Water depth, m', color: '#3987e5', format: metres, group: 'vslv-track', xTick: (v) => `${v} m`, xText: (v) => `${whole(v)} m along`,
  });
  const levels = createChart(get('[data-chart="forecast"]'), {
    title: 'Water level, m', color: '#3987e5', format: metres, group: 'vslv-days', xTick: (v) => (v % 1 ? '' : `Day ${v}`), xText: (v) => `Day ${v}`,
    limits: [{ value: dam.top, name: `Top ${metres(dam.top)}`, at: 'left' }, { value: dam.full, name: `Full ${metres(dam.full)}`, at: 'right' }],
  });
  const storage = createChart(get('[data-chart="storage"]'), {
    title: 'Stored, million m³', color: '#199e70', format: whole, group: 'vslv-storage', xTick: (v) => `${v} m`, xText: (v) => `${v} m level`,
    expectedName: 'before silt',
  });
  const profile = createChart(get('[data-chart="section"]'), {
    title: 'Bed above the sea, m', color: '#c98500', format: metres, group: 'vslv-section', xTick: (v) => `${v} km`, xText: (v) => `${v.toFixed(1)} km across`,
    expectedName: 'originally',
  });

  section.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest('button');
    if (button?.dataset.tab) events.onSettings({ tab: button.dataset.tab as DamTab });
    if (button?.dataset.do === 'land') events.onStart();
    if (button?.dataset.do === 'combine') events.onCombine();
    if (button?.dataset.do === 'again') events.onAgain();
  });
  section.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.dataset.dam) events.onSettings({ [input.dataset.dam]: Number(input.value) });
    if (input.name === 'vslv-bed') events.onSettings({ original: input.value === 'original' });
    if (input.dataset.silted !== undefined) events.onSettings({ silted: input.checked });
  });

  let shownPhase = '', drawn = -1, drawnRun: MissionRun | null = null;

  const draw = (run: MissionRun) => {
    const { phase, taken } = run;
    const reading = taken ? run.readings[taken - 1] : null;
    text('stage', {
      ready: run.descent ? 'Ready' : run.ashore ? 'On the shore' : 'No CanSat', descending: 'Under its parachute', drifting: `Sonar on, shown ${DRIFT.speedUp}×`,
      surveyed: 'Track complete', combining: 'Adding survey lines', combined: 'Survey complete',
    }[phase]);
    text('height', phase === 'ready' ? '–' : metres(run.altitude));
    text('depth', reading ? metres(reading.depth) : '–');
    text('echo', reading ? `${(reading.echo * 1000).toFixed(1)} ms` : '–');
    text('bed', reading ? metres(reading.bed) : '–');
    text('count', `${taken} of ${run.readings.length}`);
    text('drift', `${whole(run.drifted * DRIFT.speed)} m`);
    text('reach', run.descent ? `KSLV released the CanSat at its highest point. The breeze carries it ${whole(run.reach)} m from the launch site, over the shore and onto the water.` : '');
    if (taken === drawn && run === drawnRun) return;
    drawn = taken;
    drawnRun = run;
    track.set({
      time: run.readings.map((_, i) => i * DRIFT.every * DRIFT.speed),
      measured: run.readings.map((r, i) => (i < taken ? r.depth : null)), top: Math.ceil(Math.max(...run.readings.map((r) => r.depth)) * 1.3),
    });
  };

  const showCheck = (run: MissionRun) => {
    const { level, depth, passed } = run.check;
    const line = (name: string, { measured, official }: DataCheck) => `<tr><th scope="row">${name}</th><td>${measured.toFixed(2)}</td><td>${official.toFixed(2)}</td><td>${Math.abs(Number(measured.toFixed(2)) - Number(official.toFixed(2))).toFixed(2)}</td></tr>`;
    put('[data-verdict]', passed
      ? message('good', 'Mission successful', `The CanSat landed gently, sent all ${run.readings.length} readings, and they agree with the official values.`)
      : message('warn', 'The data does not agree', 'The CanSat landed and sent its readings, but they are too far from the official values.'));
    put('[data-check-table]', line('Water level', level) + line('Water depth', depth));
    put('[data-check-note]', `The level may be ${level.limit} m apart and the depth ${depth.limit} m. In a real mission, the dam's own gauge and bed survey give the official values. Here both are simulated. The CanSat finds the water level from the air pressure, compared with the launch pad's.`);
  };

  const showSilt = (survey: Survey, s: DamSettings) => {
    const { waterLoad, siltLoad, sliding, overturning } = damLoads(dam, s.level - dam.foundation, siltAtDam(dam, s.year));
    const weak = [sliding < DAM_LIMITS.sliding && `sliding, ${sliding.toFixed(2)} (needs ${DAM_LIMITS.sliding})`,
      overturning < DAM_LIMITS.overturning && `overturning, ${overturning.toFixed(2)} (needs ${DAM_LIMITS.overturning})`].filter(Boolean);
    put('[data-loads]', weak.length
      ? message('warn', 'This example section has little margin', `Too little against ${weak.join(' and ')}. Lower the water or remove silt at the dam.`)
      : message('good', 'This example section holds with margin', `Silt adds ${((siltLoad / waterLoad) * 100).toFixed(1)}% to the push of the water. The section's shape is assumed, so this says nothing about the real dam.`));
    const volume = surveyedVolume(survey);
    put('[data-silt]', row('Silt found', million(volume)) + row('Storage lost', `${((volume / dam.storage) * 100).toFixed(1)}%`)
      + row('Silt against the dam', metres(siltAtDam(dam, s.year)))
      + row('Water load, per metre', `${whole(waterLoad / 1000)} kN`) + row('Silt load, per metre', `${whole(siltLoad / 1000)} kN`)
      + row('Factor against sliding', sliding.toFixed(2)) + row('Factor against overturning', overturning.toFixed(2)));
    put('[data-removal]', surveyZones(survey).map((z) => `<tr><th scope="row">${z.id}. ${z.name}</th><td>${millions(z.volume)}</td><td>${badge(z.removal)}</td></tr>`).join(''));
  };

  const showCapacity = (survey: Survey, s: DamSettings) => {
    const days = forecast(survey, s);
    const first = (level: number) => days.find((d) => d.level >= level)?.day;
    const full = first(dam.full), over = days.find((d) => d.status === 'overtopped')?.day;
    const list = [full !== undefined && `its full level on day ${full}`, over !== undefined && `the top of the dam on day ${over}`].filter(Boolean) as string[];
    const sentence = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0];
    put('[data-flood]', !list.length
      ? message('good', 'No flood in 14 days', `The water ${s.inflow > s.outflow ? 'rises' : s.inflow < s.outflow ? 'falls' : 'stays'} ${s.inflow === s.outflow ? 'at' : 'to'} ${metres(days[FORECAST_DAYS].level)}.`)
      : message(over !== undefined ? 'bad' : 'warn', over !== undefined ? 'The dam would overtop' : 'The reservoir fills up', `At these flows the water reaches ${sentence}.`));
    levels.set({
      time: days.map((d) => d.day), measured: days.map((d) => (d.level > dam.top + 1 ? null : d.level)),
      top: 197, bottom: Math.max(135, Math.floor(Math.min(s.level, days[FORECAST_DAYS].level, 189) / 2) * 2 - 1), mark: s.day,
    });
    const now = days[s.day], level = Math.min(dam.top, now.level);
    const curve = siltedCurve(survey), original = storageAt(dam, level), actual = curve.storage(level);
    put('[data-capacity]', row('Water level', now.level > dam.top ? 'Over the top' : metres(now.level))
      + row('Water surface', `${(surfaceAreaAt(dam, level) / 1e6).toFixed(0)} km²`)
      + row('Stored in 1957', million(original)) + row(`Stored in ${s.year}`, million(actual))
      + row('Usable, full to lowest level', million(curve.storage(dam.full) - curve.storage(dam.low))));
    const x = Array.from({ length: 29 }, (_, i) => 168 + i);
    storage.set({ time: x, expected: x.map((l) => storageAt(dam, l) / 1e6), measured: x.map((l) => curve.storage(l) / 1e6), top: 11000, mark: level });
    put('[data-days]', days.map((d) => `<tr><td>${d.day}</td><td>${d.level > dam.top ? 'Over the top' : d.level.toFixed(1)}</td><td>${millions(d.storage)}</td></tr>`).join(''));
  };

  const showDepth = (survey: Survey, s: DamSettings) => {
    const points = crossSection(survey, s.section);
    profile.set({
      time: points.map((p) => (p.x - points[0].x) / 1000), expected: points.map((p) => p.original), measured: points.map((p) => p.current),
      top: 200, bottom: 140, limits: [{ value: s.level, name: `Water ${metres(s.level)}`, at: 'center' }],
    });
    const lowest = (key: 'original' | 'current') => Math.max(0, s.level - Math.min(...points.map((p) => p[key])));
    put('[data-section]', row('Deepest water here', metres(lowest('current'))) + row('Before silt', metres(lowest('original'))));
    put('[data-maintenance]', surveyZones(survey).map((z) => `<tr><th scope="row">${z.id}. ${z.name}</th><td>${z.thickness.toFixed(1)} of ${metres(z.depthBefore)}</td><td>${badge(z.maintenance)}</td></tr>`).join(''));
  };

  const show = (run: MissionRun, survey: Survey, s: DamSettings) => {
    const { phase } = run;
    const results = phase === 'combined';
    get('[data-mission]').hidden = results;
    get('[data-results]').hidden = !results;
    for (const el of all('[data-phase]')) el.hidden = !el.dataset.phase!.split(' ').includes(phase);
    get<HTMLButtonElement>('[data-do="land"]').disabled = !run.descent;
    put('[data-blocked]', run.descent || phase !== 'ready' ? '' : (run.ashore
      ? message('bad', 'The CanSat comes down on the shore', `The breeze carries it only ${whole(run.reach)} m, and the water starts ${LAUNCH_SITE.shore} m from the pad. Fly higher, or look at the boat's survey.`)
      : message('bad', 'This design never releases the CanSat', 'KSLV does not leave the pad, so there is nothing to land. Fix the design, or look at the boat\'s survey.')));
    for (const el of all<HTMLInputElement>('[data-dam]')) {
      const id = el.dataset.dam as SliderId, shown = SLIDERS[id].format(s[id]);
      el.value = String(s[id]);
      el.setAttribute('aria-valuetext', shown);
      el.parentElement!.querySelector('output')!.textContent = shown;
    }
    for (const el of all<HTMLInputElement>('[name="vslv-bed"]')) el.checked = (el.value === 'original') === s.original;
    get<HTMLInputElement>('[data-silted]').checked = s.silted;
    for (const el of all('[data-tab]')) el.setAttribute('aria-pressed', String(el.dataset.tab === s.tab));
    for (const el of all('[data-view-of]')) el.hidden = el.dataset.viewOf !== s.tab;
    if (phase === 'surveyed') showCheck(run);
    if (results) ({ silt: showSilt, capacity: showCapacity, depth: showDepth })[s.tab](survey, s);
    if (phase !== shownPhase) {
      const lost = document.activeElement === document.body || section.contains(document.activeElement);
      if (shownPhase && lost) {
        const next = all<HTMLButtonElement>({ surveyed: '.vslv-primary[data-do="combine"]', combined: `[data-tab="${s.tab}"]`, ready: '[data-do="land"]' }[phase as string] ?? '[data-do="combine"]');
        next.find((b) => b.offsetParent)?.focus({ preventScroll: true });
      }
      if (shownPhase) section.parentElement!.scrollTop = 0;
      shownPhase = phase;
    }
    draw(run);
  };

  return { show, draw, dispose() { for (const c of [track, levels, storage, profile]) c.dispose(); } };
}
