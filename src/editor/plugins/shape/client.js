// Shapes, drawn as SVG in millimetres. A good template for a simple plugin:
// no editing logic, just `fields` + `render`.
const NS = 'http://www.w3.org/2000/svg';

function burst(w, h, n = 14, depth = 0.25) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI * i) / n - Math.PI / 2;
    const r = i % 2 ? 1 - depth : 1;
    pts.push(`${(w / 2 + (Math.cos(a) * r * w) / 2).toFixed(2)},${(h / 2 + (Math.sin(a) * r * h) / 2).toFixed(2)}`);
  }
  return pts.join(' ');
}

export default function (zine) {
  zine.registerElement('shape', {
    label: 'Shape',
    icon: '◆',
    create: () => ({ w: 40, h: 30, props: { shape: 'rect', fill: '#000000', stroke: 'transparent', sw: 0.5 } }),
    render(node, el) {
      const p = el.props;
      const { w, h } = el;
      const sw = p.stroke && p.stroke !== 'transparent' ? p.sw ?? 0.5 : 0;
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      svg.style.overflow = 'visible';
      let s;
      switch (p.shape) {
        case 'ellipse':
          s = document.createElementNS(NS, 'ellipse');
          s.setAttribute('cx', w / 2);
          s.setAttribute('cy', h / 2);
          s.setAttribute('rx', Math.max(0, w / 2 - sw / 2));
          s.setAttribute('ry', Math.max(0, h / 2 - sw / 2));
          break;
        case 'line':
          s = document.createElementNS(NS, 'line');
          s.setAttribute('x1', 0);
          s.setAttribute('y1', h / 2);
          s.setAttribute('x2', w);
          s.setAttribute('y2', h / 2);
          break;
        case 'burst':
          s = document.createElementNS(NS, 'polygon');
          s.setAttribute('points', burst(w, h, p.points ?? 14, (p.depth ?? 25) / 100));
          break;
        default:
          s = document.createElementNS(NS, 'rect');
          s.setAttribute('x', sw / 2);
          s.setAttribute('y', sw / 2);
          s.setAttribute('width', Math.max(0, w - sw));
          s.setAttribute('height', Math.max(0, h - sw));
          s.setAttribute('rx', p.radius ?? 0);
      }
      const isLine = p.shape === 'line';
      s.setAttribute('fill', isLine ? 'none' : p.fill || 'transparent');
      s.setAttribute('stroke', isLine ? p.fill || '#000' : p.stroke || 'transparent');
      s.setAttribute('stroke-width', isLine ? p.sw ?? 0.5 : sw);
      if (p.dash) s.setAttribute('stroke-dasharray', `${(p.sw ?? 0.5) * 3} ${(p.sw ?? 0.5) * 2}`);
      svg.append(s);
      node.replaceChildren(svg);
      node.style.overflow = 'visible';
      node.style.opacity = String((p.opacity ?? 100) / 100);
    },
    fields: [
      { key: 'shape', label: 'shape', type: 'select', options: [['rect', 'box'], ['ellipse', 'ellipse'], ['line', 'line'], ['burst', 'starburst']] },
      { key: 'fill', label: 'color', type: 'color', nullable: true, default: '#000000' },
      { key: 'stroke', label: 'outline', type: 'color', nullable: true, default: 'transparent', when: (el) => el.props.shape !== 'line' },
      { key: 'sw', label: 'stroke mm', type: 'range', min: 0.1, max: 5, step: 0.1, default: 0.5 },
      { key: 'dash', label: 'dashed', type: 'checkbox' },
      { key: 'radius', label: 'corners mm', type: 'range', min: 0, max: 20, step: 0.5, default: 0, when: (el) => (el.props.shape || 'rect') === 'rect' },
      { key: 'points', label: 'points', type: 'range', min: 5, max: 40, step: 1, default: 14, when: (el) => el.props.shape === 'burst' },
      { key: 'depth', label: 'depth %', type: 'range', min: 5, max: 60, step: 1, default: 25, when: (el) => el.props.shape === 'burst' },
      { key: 'opacity', label: 'opacity', type: 'range', min: 5, max: 100, step: 1, default: 100 },
    ],
  });
}
