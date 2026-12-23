import { expect, it } from 'vitest';
import { assess } from '../src/assess';
import { DEFAULT_DESIGN, toVehicle } from '../src/design';
import { showFallback } from '../src/ui/fallback';

const render = (design = DEFAULT_DESIGN) => {
  const root = { innerHTML: '' } as HTMLElement;
  showFallback(root, '/vslv/', assess(design), toVehicle(design));
  return root.innerHTML;
};

it('shows the picture and the calculated flight without WebGL', () => {
  const html = render();
  expect(html).toContain('src="/vslv/preview.webp"');
  expect(html).toContain('150 mm wide');
  expect(html).toContain('1,225 m');
});

it('leaves out flight figures for a design that cannot fly', () => {
  const html = render({ ...DEFAULT_DESIGN, throat: 0.012 });
  expect(assess({ ...DEFAULT_DESIGN, throat: 0.012 }).flight.problems).not.toEqual([]);
  expect(html).not.toMatch(/NaN|null|Infinity/);
});
