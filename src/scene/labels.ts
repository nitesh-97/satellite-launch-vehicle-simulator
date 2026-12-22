import * as THREE from 'three';

export interface Label {
  id: string;
  text: string;
  /** World position the label points at. */
  position: THREE.Vector3;
  side: 'left' | 'right';
  /** Draws a CG or CP symbol at the anchor instead of a plain dot. */
  marker?: 'cg' | 'cp';
  /** Draws attention to this label. */
  strong?: boolean;
}

interface Entry { label: Label; box: HTMLElement; dot: HTMLElement; line: SVGLineElement; width: number; height: number }

const GAP = 4;

/** Text labels with leader lines, drawn over the canvas and kept apart from each other. */
export class LabelLayer {
  private readonly root = document.createElement('div');
  private readonly svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly entries = new Map<string, Entry>();
  private readonly point = new THREE.Vector3();

  constructor(private readonly host: HTMLElement) {
    this.root.className = 'vslv-labels';
    this.root.append(this.svg);
    host.append(this.root);
  }

  set(labels: Label[]) {
    const keep = new Set(labels.map((l) => l.id));
    for (const [id, entry] of this.entries) {
      if (keep.has(id)) continue;
      entry.box.remove();
      entry.dot.remove();
      entry.line.remove();
      this.entries.delete(id);
    }
    for (const label of labels) {
      let entry = this.entries.get(label.id);
      if (!entry) {
        const box = document.createElement('span');
        const dot = document.createElement('i');
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        if (label.marker) dot.className = `vslv-${label.marker}`;
        entry = { label, box, dot, line, width: 0, height: 0 };
        this.entries.set(label.id, entry);
        this.svg.append(line);
        this.root.append(dot, box);
      }
      entry.label = label;
      entry.box.classList.toggle('vslv-strong', !!label.strong);
      if (entry.box.textContent !== label.text) {
        entry.box.textContent = label.text;
        entry.width = 0; // measure again
      }
    }
  }

  update(camera: THREE.Camera) {
    if (!this.entries.size) return;
    const { clientWidth: w, clientHeight: h } = this.host;
    const placed = [...this.entries.values()].map((entry) => {
      if (!entry.width) {
        entry.width = entry.box.offsetWidth;
        entry.height = entry.box.offsetHeight;
      }
      const p = this.point.copy(entry.label.position).project(camera);
      return { entry, visible: p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1, x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h, top: 0 };
    });
    for (const side of ['left', 'right'] as const) {
      let next = GAP;
      for (const item of placed.filter((i) => i.visible && i.entry.label.side === side).sort((a, b) => a.y - b.y)) {
        item.top = Math.max(next, item.y - item.entry.height / 2);
        next = item.top + item.entry.height + GAP;
      }
    }
    const reach = Math.min(110, w * 0.13);
    for (const { entry, visible, x, y, top } of placed) {
      const { box, dot, line, width, height, label } = entry;
      for (const el of [box, dot, line]) el.style.display = visible ? '' : 'none';
      if (!visible) continue;
      const left = label.side === 'left'
        ? Math.max(GAP, x - reach - width)
        : Math.min(w - width - GAP, x + reach);
      box.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
      dot.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      line.setAttribute('x1', x.toFixed(1));
      line.setAttribute('y1', y.toFixed(1));
      line.setAttribute('x2', (label.side === 'left' ? left + width : left).toFixed(1));
      line.setAttribute('y2', (top + height / 2).toFixed(1));
    }
  }

  dispose() {
    this.root.remove();
  }
}
