import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';

const INK = '#b9c2b0', GRID = 'rgba(255,255,255,0.09)', EXPECTED = '#c9d0c2', SURFACE = '#151a12';
const FONT = '12px "Segoe UI", system-ui, sans-serif';

interface Limit { value: number; name: string; at?: 'left' | 'center' | 'right' }

export interface ChartOptions {
  title: string;
  color: string;
  /** Turns a plotted value into text. */
  format: (value: number) => string;
  /** Dashed lines with a name. */
  limits?: Limit[];
  /** Words for values on the x axis, and in the readout. Seconds unless given. */
  xTick?: (x: number) => string;
  xText?: (x: number) => string;
  expectedName?: string;
  /** Charts in the same group share their pointer position. */
  group?: string;
}
export interface ChartData {
  time: number[];
  /** Left out when there is nothing to compare with. */
  expected?: number[];
  measured: (number | null)[];
  top: number;
  bottom?: number;
  /** Last time shown. Defaults to the end of the data. */
  span?: number;
  /** Replaces the chart's own limits. */
  limits?: Limit[];
  /** Marks the measured value nearest this x. */
  mark?: number;
}

/** Values against time, with an optional expected line and a readout that follows the pointer. */
export function createChart(host: HTMLElement, { title, color, format, limits = [], group = 'vslv-test', xTick = (x) => `${x} s`, xText, expectedName = 'expected' }: ChartOptions) {
  host.className = 'vslv-chart';
  host.innerHTML = '<h3><span></span><output></output></h3><div></div>';
  host.querySelector('span')!.textContent = title;
  const readout = host.querySelector('output')!;
  const area = host.querySelector('div')!;
  let data: ChartData = { time: [0, 1], expected: [0, 0], measured: [null, null], top: 1 };
  let last = -1; // newest measured index

  const nearest = (x: number) => data.time.reduce((best, t, i) => (Math.abs(t - x) < Math.abs(data.time[best] - x) ? i : best), 0);

  const describe = (index: number | null | undefined) => {
    const marked = data.mark === undefined ? last : nearest(data.mark);
    const i = index ?? marked;
    const value = i >= 0 ? data.measured[i] : null;
    const { time, expected } = data;
    const parts = value == null ? [] : [format(value)];
    if (index != null && expected) parts.push(`${format(expected[i])} ${expectedName}`);
    readout.textContent = parts.length ? `${xText ? xText(time[i]) : `${time[i].toFixed(expected ? 2 : 1)} s`}: ${parts.join(', ')}` : '';
  };
  const axis = { stroke: INK, font: FONT, grid: { stroke: GRID, width: 1 }, ticks: { show: false } };
  const series = () => [data.time, data.expected ?? data.time.map(() => null), data.measured] as uPlot.AlignedData;
  const height = () => (host.closest('.vslv')!.clientHeight < 560 ? 104 : 128);

  const plot = new uPlot({
    width: Math.max(200, host.clientWidth), height: height(),
    padding: [8, 18, 0, 0], legend: { show: false },
    cursor: {
      y: false, drag: { x: false, y: false }, sync: { key: group },
      points: { size: 9, width: 2, stroke: SURFACE, fill: color, show: (u, i) => {
        const dot = document.createElement('div');
        dot.style.display = i === 2 ? '' : 'none';
        void u;
        return dot;
      } },
    },
    scales: { x: { time: false, range: () => [data.time[0], data.span ?? data.time[data.time.length - 1]] }, y: { range: () => [data.bottom ?? 0, data.top] } },
    axes: [
      { ...axis, size: 24, gap: 4, space: 44, values: (_, ticks) => ticks.map((t) => xTick(+t.toFixed(2)).replace('-', '−')) },
      { ...axis, size: 46, gap: 6, space: 30, values: (_, ticks) => ticks.map((t) => t.toLocaleString('en').replace('-', '−')) },
    ],
    series: [
      {},
      { stroke: EXPECTED, width: 1.5, points: { show: false } },
      { stroke: color, width: 2, points: { show: false } },
    ],
    hooks: {
      setCursor: [(u) => describe(u.cursor.idx)],
      draw: [(u) => {
        const { ctx, bbox } = u;
        const ratio = devicePixelRatio;
        ctx.save();
        ctx.fillStyle = ctx.strokeStyle = INK;
        ctx.lineWidth = 1.5 * ratio;
        ctx.font = `${12 * devicePixelRatio}px "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        for (const { value, name, at: side = 'right' } of data.limits ?? limits) {
          const y = u.valToPos(value, 'y', true);
          ctx.setLineDash([6 * ratio, 4 * ratio]);
          ctx.beginPath();
          ctx.moveTo(bbox.left, y);
          ctx.lineTo(bbox.left + bbox.width, y);
          ctx.stroke();
          ctx.textAlign = side;
          ctx.fillText(name, bbox.left + { left: 4, center: bbox.width / 2, right: bbox.width - 2 }[side], y - 2 * ratio);
        }
        const at = data.mark === undefined ? null : nearest(data.mark);
        const value = at === null ? null : data.measured[at];
        if (at !== null && value !== null) {
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(u.valToPos(data.time[at], 'x', true), u.valToPos(value, 'y', true), 5 * ratio, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = SURFACE;
          ctx.lineWidth = 2 * ratio;
          ctx.stroke();
        }
        ctx.restore();
      }],
    },
  }, series(), area);

  const observer = new ResizeObserver(() => {
    if (host.clientWidth) plot.setSize({ width: host.clientWidth, height: height() });
  });
  observer.observe(host);

  return {
    set(next: ChartData) {
      data = next;
      last = -1;
      for (let i = next.measured.length - 1; i >= 0 && last < 0; i--) if (next.measured[i] !== null) last = i;
      plot.setData(series());
      describe(plot.cursor.idx);
    },
    dispose() {
      observer.disconnect();
      plot.destroy();
    },
  };
}
