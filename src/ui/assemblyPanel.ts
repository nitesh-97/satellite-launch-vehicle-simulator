import { SEQUENCE, STEPS, balance, fittedParts, isPart, type Part, type PartId, type Step } from '../assembly';

export type AssemblyRow = Step;
export interface AssemblyState {
  parts: Record<PartId, Part>;
  fitted: number;
  selected: AssemblyRow | null;
  auto: boolean;
  /** One line about what just happened. */
  note: string;
}
export interface AssemblyEvents {
  onNext(): void;
  onAuto(): void;
  onRestart(): void;
  onSelect(row: AssemblyRow | null): void;
}

/** Steps that are not parts: name, button text and explanation. */
const ACTIONS: Record<Exclude<Step, PartId>, [name: string, button: string, text: string]> = {
  release: ['Parachute release test', 'Test the parachute release', 'The avionics open the nose, then the middle band, as they will in flight. This is done on the ground before the motor goes in, so a mistake cannot involve propellant.'],
  rail: ['Mount on the guide rail', 'Mount on the rail', 'Two lugs slide onto the guide rail, which steers KSLV until it is fast enough for the fins to work. There is still no igniter in the motor.'],
};
const rows: AssemblyRow[] = ['airframe', ...SEQUENCE];

/** Fills the Assembly section. Everything on the bench can also be done from here. */
export function createAssemblyPanel(section: HTMLElement, events: AssemblyEvents) {
  section.innerHTML = `
    <h2>Put KSLV together</h2>
    <p class="vslv-hint">Drag each part onto the rocket, or use the buttons.</p>
    <div class="vslv-buttons">
      <button type="button" class="vslv-primary" data-do="next"></button>
      <button type="button" class="vslv-primary" data-stage="launch">Continue to launch</button>
      <button type="button" data-do="auto"></button>
      <button type="button" data-do="restart">Start again</button>
    </div>
    <p class="vslv-status" role="status"></p>
    <dl>
      <div class="vslv-metric"><dt>Steps done</dt><dd><b data-out="steps"></b></dd></div>
      <div class="vslv-metric"><dt>Mass so far</dt><dd><b data-out="mass"></b></dd></div>
      <div class="vslv-metric"><dt>Balance point from the nose</dt><dd><b data-out="cg"></b></dd></div>
    </dl>
    <ol class="vslv-parts">${rows.map((id) => `<li data-row="${id}"><button type="button" aria-expanded="false"><i></i><b></b><small></small></button><p hidden></p></li>`).join('')}</ol>`;
  const get = <T extends HTMLElement>(selector: string) => section.querySelector<T>(selector)!;
  const next = get<HTMLButtonElement>('[data-do="next"]');
  const proceed = get('[data-stage="launch"]');
  const auto = get<HTMLButtonElement>('[data-do="auto"]');
  const restart = get<HTMLButtonElement>('[data-do="restart"]');
  const status = get('.vslv-status');
  let shown: AssemblyRow | null = null;

  section.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest('button');
    if (!button) return;
    const row = button.closest<HTMLElement>('[data-row]')?.dataset.row as AssemblyRow | undefined;
    if (row) events.onSelect(row === shown ? null : row);
    else if (button === next) events.onNext();
    else if (button === auto) events.onAuto();
    else if (button === restart) events.onRestart();
  });

  return ({ parts, fitted, selected, auto: running, note }: AssemblyState) => {
    const complete = fitted === STEPS;
    const { mass, cg } = balance(fittedParts(parts, fitted));
    // A hidden button drops keyboard focus, so hand it on.
    const hadFocus = document.activeElement === next || document.activeElement === auto;
    next.hidden = auto.hidden = complete;
    proceed.hidden = !complete;
    if (complete && hadFocus) proceed.focus();
    const step = SEQUENCE[fitted];
    if (step) next.textContent = isPart(step) ? `Add next: ${parts[step].name}` : ACTIONS[step][1];
    auto.textContent = running ? 'Stop' : 'Auto-assemble';
    restart.disabled = fitted === 0;
    const text = note || 'The body tube is on the stand. The fins go on first, and the loaded motor goes in last.';
    if (status.textContent !== text) status.textContent = text;
    get('[data-out="steps"]').textContent = `${fitted} of ${STEPS}`;
    get('[data-out="mass"]').textContent = `${mass.toFixed(1)} kg`;
    get('[data-out="cg"]').textContent = `${cg.toFixed(2)} m`;
    shown = selected;
    rows.forEach((id, i) => {
      const li = get(`[data-row="${id}"]`);
      const state = i <= fitted ? 'done' : i === fitted + 1 ? 'next' : 'later';
      const name = isPart(id) ? parts[id].name : ACTIONS[id][0];
      li.dataset.state = state;
      li.querySelector('b')!.textContent = name;
      li.querySelector('small')!.textContent = isPart(id) ? `${parts[id].mass.toFixed(1)} kg` : '';
      const button = li.querySelector('button')!;
      button.setAttribute('aria-expanded', String(id === selected));
      button.setAttribute('aria-label', `${name}, ${{ done: 'done', next: 'next', later: 'not done yet' }[state]}`);
      const text = li.querySelector('p')!;
      text.hidden = id !== selected;
      text.textContent = isPart(id) ? parts[id].purpose : ACTIONS[id][2];
    });
  };
}
