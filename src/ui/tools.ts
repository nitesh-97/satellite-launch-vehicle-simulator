const icon = (path: string) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const SPEAKER = '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/>';
const ICONS = {
  on: icon(`${SPEAKER}<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>`),
  off: icon(`${SPEAKER}<path d="m16 9.5 5 5m0-5-5 5"/>`),
  grow: icon('<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>'),
  shrink: icon('<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>'),
};

/** Sound and full-screen buttons over the 3D view. `whole` is what fills the screen. */
export function createTools(host: HTMLElement, whole: HTMLElement, onSound: (on: boolean) => void) {
  const bar = document.createElement('div');
  bar.className = 'vslv-tools';
  bar.innerHTML = '<button type="button" aria-pressed="false" aria-label="Sound" title="Turn sound on"></button><button type="button"></button>';
  host.append(bar);
  const [sound, full] = bar.querySelectorAll('button');
  let on = false;
  const showSound = () => {
    sound.innerHTML = on ? ICONS.on : ICONS.off;
    sound.setAttribute('aria-pressed', String(on));
    sound.title = on ? 'Turn sound off' : 'Turn sound on';
  };
  sound.addEventListener('click', () => {
    on = !on;
    onSound(on);
    showSound();
  });
  showSound();

  const isFull = () => document.fullscreenElement === whole;
  const showFull = () => {
    full.innerHTML = isFull() ? ICONS.shrink : ICONS.grow;
    full.title = isFull() ? 'Leave full screen' : 'Full screen';
    full.setAttribute('aria-label', full.title);
  };
  // iPhones, and frames without permission, cannot fill the screen.
  full.hidden = !document.fullscreenEnabled;
  full.addEventListener('click', () => {
    void (isFull() ? document.exitFullscreen() : whole.requestFullscreen()).catch(() => { full.hidden = true; });
  });
  document.addEventListener('fullscreenchange', showFull);
  showFull();
  return { dispose: () => document.removeEventListener('fullscreenchange', showFull) };
}
