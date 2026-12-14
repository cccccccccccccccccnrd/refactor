// Images. Upload with the toolbar button, drag files onto the page, or paste from the clipboard.
const LOOKS = {
  color: 'grayscale(1)', // older pictures set to colour print grey anyway
  gray: 'grayscale(1)',
  'b/w': 'grayscale(1) contrast(4)',
  xerox: 'grayscale(1) contrast(2.2) brightness(1.15)',
  sepia: 'grayscale(1)',
};

// Dithering turns the picture into pure black dots, like a photocopy or a risograph. It is drawn on a
// canvas from the full image (same crop, look, brightness, contrast and invert as without it), at one
// canvas pixel per dot, then scaled up crisply so the dots stay sharp on screen and in the PDF.
const DITHERS = [['off', 'off'], ['floyd', 'Floyd–Steinberg'], ['atkinson', 'Atkinson'], ['bayer', 'ordered (Bayer)'], ['halftone', 'halftone'], ['threshold', 'threshold']];
const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];
const PX_PER_MM = 300 / 25.4; // output sharpness: 300 dpi

function ditherGray(g, w, h, mode, threshold) {
  const t = threshold * 255;
  const out = new Uint8Array(w * h); // 1 = ink
  if (mode === 'floyd' || mode === 'atkinson') {
    const f = Float32Array.from(g);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const old = f[i];
        const ink = old < t;
        out[i] = ink ? 1 : 0;
        const err = old - (ink ? 0 : 255);
        const add = (dx, dy, k) => {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && xx < w && yy < h) f[yy * w + xx] += err * k;
        };
        if (mode === 'floyd') {
          add(1, 0, 7 / 16); add(-1, 1, 3 / 16); add(0, 1, 5 / 16); add(1, 1, 1 / 16);
        } else {
          const k = 1 / 8; // Atkinson spreads only 3/4 of the error: lighter, crisper
          add(1, 0, k); add(2, 0, k); add(-1, 1, k); add(0, 1, k); add(1, 1, k); add(0, 2, k);
        }
      }
    }
  } else if (mode === 'bayer') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      out[i] = g[i] < ((BAYER8[(y % 8) * 8 + (x % 8)] + 0.5) / 64) * 255 + (t - 127.5) ? 1 : 0;
    }
  } else if (mode === 'halftone') {
    // round dots on a 45° screen, 6 dots per cell
    const cell = 6;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const u = ((x + y) / Math.SQRT2) / cell, v = ((x - y) / Math.SQRT2) / cell;
      const du = u - Math.floor(u) - 0.5, dv = v - Math.floor(v) - 0.5;
      const spot = 1 - Math.sqrt(du * du + dv * dv) / 0.7071; // 1 in the cell centre, 0 at its corners
      out[i] = 1 - g[i] / 255 > 1 - spot + (0.5 - threshold) ? 1 : 0;
    }
  } else {
    for (let i = 0; i < out.length; i++) out[i] = g[i] < t ? 1 : 0;
  }
  return out;
}

function drawDithered(canvas, img, el, filter) {
  const p = el.props;
  const dot = Math.max(0.1, p.dot ?? 0.4); // mm per dot
  const w = Math.max(1, Math.min(1600, Math.round(el.w / dot)));
  const h = Math.max(1, Math.min(1600, Math.round(el.h / dot)));
  const iw = img.naturalWidth, ih = img.naturalHeight;
  if (!iw || !ih) return;

  // the image placed like object-fit / object-position would place it
  const src = document.createElement('canvas');
  src.width = w; src.height = h;
  const c = src.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w, h);
  let dw = w, dh = h;
  const fit = p.fit || 'cover';
  if (fit !== 'fill') {
    const s = (fit === 'cover' ? Math.max : Math.min)(w / iw, h / ih);
    dw = iw * s; dh = ih * s;
  }
  const dx = (w - dw) * ((p.fx ?? 50) / 100), dy = (h - dh) * ((p.fy ?? 50) / 100);
  c.imageSmoothingQuality = 'high';
  c.filter = filter || 'none';
  c.drawImage(img, dx, dy, dw, dh);
  c.filter = 'none';

  const data = c.getImageData(0, 0, w, h).data;
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) {
    const a = data[i * 4 + 3] / 255; // transparent parts count as paper
    g[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) * a + 255 * (1 - a);
  }
  const ink = ditherGray(g, w, h, p.dither, (p.threshold ?? 50) / 100);

  const small = c.createImageData(w, h);
  const paper = p.paper === false ? 0 : 255; // see-through: no paper behind the dots
  for (let i = 0; i < ink.length; i++) {
    const o = i * 4;
    if (ink[i]) { small.data[o] = small.data[o + 1] = small.data[o + 2] = 0; small.data[o + 3] = 255; }
    else { small.data[o] = small.data[o + 1] = small.data[o + 2] = 255; small.data[o + 3] = paper; }
  }
  c.putImageData(small, 0, 0);

  // scale up by a whole number so every dot stays a crisp square
  const k = Math.max(1, Math.min(Math.ceil(dot * PX_PER_MM), Math.floor(4000 / Math.max(w, h))));
  canvas.width = w * k; canvas.height = h * k;
  const out = canvas.getContext('2d');
  out.imageSmoothingEnabled = false;
  out.clearRect(0, 0, canvas.width, canvas.height);
  out.drawImage(src, 0, 0, canvas.width, canvas.height);
}

const safeSrc = (src) => (typeof src === 'string' && (src.startsWith('/uploads/') || src.startsWith('data:image/')) ? src : '');

export default function (zine) {
  // fit an image of iw×ih into the page, at most `max` of the page size
  const sizeFor = (iw, ih, max = 0.7) => {
    let w = zine.PAGE.w * max;
    let h = (w * ih) / iw;
    if (h > zine.PAGE.h * max) {
      h = zine.PAGE.h * max;
      w = (h * iw) / ih;
    }
    return { w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10 };
  };

  async function addFiles(files, at) {
    files = files.filter((f) => f.type.startsWith('image/'));
    if (!files.length) return false;
    zine.toast(`Uploading ${files.length > 1 ? `${files.length} images` : 'image'}…`);
    for (const [i, file] of files.entries()) {
      const { url, w, h } = await zine.upload(file);
      const pos = at ? { x: at.x + i * 5, y: at.y + i * 5 } : undefined;
      zine.add('image', { ...sizeFor(w, h), at: pos, props: { src: url, iw: w, ih: h, fit: 'cover', look: 'color' } });
    }
    return true;
  }

  zine.registerElement('image', {
    label: 'Image',
    icon: '▣',
    keepAspect: true,
    async add() {
      const files = await zine.pickFiles({ accept: 'image/*', multiple: true });
      try {
        await addFiles(files);
      } catch (e) {
        zine.toast(e.message);
      }
    },
    create: () => ({ w: 60, h: 40, props: { src: '', fit: 'cover', look: 'color' } }),
    render(node, el) {
      const p = el.props;
      const src = safeSrc(p.src);
      if (!src) {
        node.replaceChildren();
        node.className = 'el-inner image-empty';
        node.textContent = 'double-click to choose an image';
        return;
      }
      node.className = 'el-inner';
      let img = node.querySelector('img');
      if (!img) {
        img = document.createElement('img');
        img.draggable = false;
        img.alt = '';
        node.replaceChildren(img);
      }
      if (img.getAttribute('src') !== src) img.src = src;
      const filters = [LOOKS[p.look] || ''];
      if (p.brightness != null && p.brightness !== 100) filters.push(`brightness(${p.brightness}%)`);
      if (p.contrast != null && p.contrast !== 100) filters.push(`contrast(${p.contrast}%)`);
      if (p.invert) filters.push('invert(1)');
      node.style.borderRadius = p.round ? `${p.round}mm` : '';

      const dither = p.dither && p.dither !== 'off';
      let canvas = node.querySelector('canvas');
      if (dither) {
        if (!canvas) {
          canvas = document.createElement('canvas');
          canvas.className = 'image-dither';
          node.append(canvas);
        }
        canvas.style.opacity = String((p.opacity ?? 100) / 100);
        img.style.display = 'none'; // still loads, and print waits for it
        // dithering is costly: only again when something it depends on changed (canvas.dataset.sig, also
        // read by magazine mode's live pages to reuse their picture of it)
        const sig = JSON.stringify([src, el.w, el.h, p, filters]);
        const draw = () => {
          if (canvas.dataset.sig === sig) return;
          drawDithered(canvas, img, el, filters.join(' ').trim());
          canvas.dataset.sig = sig;
        };
        img.onload = null;
        if (img.complete && img.naturalWidth) draw();
        else img.onload = draw;
        return;
      }
      canvas?.remove();
      img.onload = null;
      Object.assign(img.style, {
        width: '100%',
        height: '100%',
        display: 'block',
        objectFit: p.fit || 'cover',
        objectPosition: `${p.fx ?? 50}% ${p.fy ?? 50}%`,
        filter: filters.join(' ').trim() || 'none',
        opacity: String((p.opacity ?? 100) / 100),
      });
    },
    // double-click: replace the picture, keep position and size
    edit(node, el, ctx) {
      zine.pickFiles({ accept: 'image/*' }).then(async ([file]) => {
        try {
          if (file) {
            const { url, w, h } = await zine.upload(file);
            ctx.commit({ src: url, iw: w, ih: h });
          }
        } catch (e) {
          zine.toast(e.message);
        }
        ctx.done();
      });
    },
    fields: [
      { key: 'fit', label: 'fit', type: 'select', options: [['cover', 'crop to box'], ['contain', 'fit inside'], ['fill', 'stretch']] },
      { key: 'fx', label: 'crop x %', type: 'range', min: 0, max: 100, step: 1, default: 50, when: (el) => (el.props.fit || 'cover') === 'cover' },
      { key: 'fy', label: 'crop y %', type: 'range', min: 0, max: 100, step: 1, default: 50, when: (el) => (el.props.fit || 'cover') === 'cover' },
      { key: 'look', label: 'look', type: 'select', options: ['gray', 'b/w', 'xerox'] }, // black-and-white print: no colour looks
      { key: 'brightness', label: 'brightness', type: 'range', min: 20, max: 200, step: 1, default: 100 },
      { key: 'contrast', label: 'contrast', type: 'range', min: 20, max: 300, step: 1, default: 100 },
      { key: 'dither', label: 'dither', type: 'select', options: DITHERS },
      { key: 'dot', label: 'dot size mm', type: 'range', min: 0.15, max: 2, step: 0.05, default: 0.4, when: (el) => el.props.dither && el.props.dither !== 'off' },
      { key: 'threshold', label: 'threshold %', type: 'range', min: 5, max: 95, step: 1, default: 50, when: (el) => el.props.dither && el.props.dither !== 'off' },
      { key: 'paper', label: 'white paper', type: 'checkbox', default: true, when: (el) => el.props.dither && el.props.dither !== 'off' },
      { key: 'opacity', label: 'opacity', type: 'range', min: 5, max: 100, step: 1, default: 100 },
      { key: 'round', label: 'corners mm', type: 'range', min: 0, max: 30, step: 0.5, default: 0 },
      { key: 'invert', label: 'invert', type: 'checkbox' },
    ],
    inspector(box, el, { update }) {
      if (!el.props.iw) return;
      box.append(
        zine.h('button.ghost', {
          onclick: () => {
            const { iw, ih } = el.props;
            update({ h: Math.round(((el.w * ih) / iw) * 10) / 10, props: { fit: 'cover' } });
          },
        }, '↕ reset aspect ratio'),
      );
    },
  });

  zine.addDropHandler(async (dt, at) => addFiles([...(dt.files || [])], at));
}
