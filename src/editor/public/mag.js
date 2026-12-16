// Magazine mode: the finished zine as a stapled booklet in 3D, to flip through. The browser draws the pages
// itself from the editor's own pages (page-picture.js); three.js bends the paper. Loaded only when the mode is first opened.
//
// The booklet: leaves hinged at the spine (x = 0), lying on a table (the y = 0 plane), the spine along z.
// Leaf k carries page 2k+1 on its front and 2k+2 on its back. At spread s, leaves 0..s-1 lie on the left.

import * as THREE from '/vendor/three/three.module.js';
import { bookletPages, readingOrder } from './booklet-info.js';
import { pagePicture } from './page-picture.js';
import { wheelScale, wheelStep } from './wheel.js';

const T = 0.32; // paper thickness, mm (thick, so the stack shows, and grows visibly as pages are added)
const BASE = 0.3; // the lowest leaf, above the table
const GUTTER = 7; // how far from the spine the pages rise to their stack height, mm
const SEG = 48; // segments across a leaf, for bending
const FLIP_MS = 900;
const CURL = 0.75; // how much the outer edge lags behind while a leaf turns, radians
// an open booklet never lies flat: the halves rise from the spine and sag back toward the table at the edges
const RISE = 0.44; // radians, at the spine: the open spread's two pages
const FAN = 0.035; // radians each leaf further under rests flatter, so the pages behind fan out at the edge
const FLOOR = 0.05; // the flattest a resting leaf gets
// closed, the stack doesn't lie quite flat either: every leaf above the bottom one lifts a little more, so the
// pages under the cover show at its edge
const PUFF = 0.012, PUFF_MAX = 0.13;
const SAG = 0.5; // radians the outer edge bends back down
// the staples: two, a quarter in from top and bottom, legs 12 mm apart
const STAPLE_LEGS = 4.2; // mm from the staple's middle to each leg

let M = null; // the open magazine

export const magOpen = () => !!M;

export function magGoToPage(id) {
  M?.goToPage?.(id);
}

function spreadForPage(ids, id) {
  const index = ids.indexOf(id);
  if (index < 0) return null;
  const page = readingOrder(ids.length).indexOf(index) + 1;
  return Math.floor(page / 2);
}

// Move the live sheets, not screenshots: their text, pictures and zoom stay intact.
let finishMorph;
function morph(m, opening) {
  const stage = document.querySelector('#stage');
  const animations = [];
  const timing = { duration: 780, direction: opening ? 'normal' : 'reverse', fill: 'both' };
  const animate = (node, frames) => animations.push(node.animate(frames, timing));
  const done = () => {
    finishMorph = null;
    stage.classList.remove('morphing');
    for (const animation of animations) {
      animation.onfinish = null;
      animation.cancel();
    }
    if (!opening) {
      m.renderer?.dispose();
      m.disposables?.forEach(d => d.dispose());
      m.root.remove();
    }
  };
  if (!m.paper || !m.root.classList.contains('in') || matchMedia('(prefers-reduced-motion: reduce)').matches) return done();

  stage.classList.add('morphing');
  const current = m.live.node(m.live.ids().indexOf(m.pageId))?.closest('.spread');
  for (const spread of stage.querySelectorAll('.spread')) {
    if (spread === current) continue;
    const rect = spread.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= innerHeight) continue;
    animate(spread, [{ opacity: 1, easing: 'ease-out' }, { opacity: 0, offset: .38 }, { opacity: 0 }]);
  }
  for (const side of [-1, 1]) {
    const sheet = m.paper(side);
    if (!sheet) continue;
    const { slot, transform } = sheet;
    animate(slot, [
      { transform: 'none', easing: 'cubic-bezier(.32,0,.2,1)' },
      { transform, offset: .57 },
      { transform },
    ]);
  }
  // Carry both surfaces through the same motion while the texture replaces the live text.
  const lift = [
    { transform: 'none', easing: 'ease-in-out' },
    { transform: 'translateY(-10px) scale(1.035)', offset: .43, easing: 'ease-in-out' },
    { transform: 'none' },
  ];
  animate(stage, lift);
  animate(m.root.querySelector('canvas'), lift);
  animate(m.root.querySelector('.mag-overlay'), lift);
  animate(stage, [{ opacity: 1 }, { opacity: 1, offset: .53, easing: 'ease-in' }, { opacity: 0 }]);
  animate(m.root, [{ opacity: 0 }, { opacity: 0, offset: .38, easing: 'ease-in-out' }, { opacity: 1 }]);
  finishMorph = done;
  animations.at(-1).onfinish = done;
}

/** Opens the magazine at the requested page. `live`: the editor's pages, to draw the paper from as they
 *  change ({ node(zineIndex) → its .page, ids() → the zine's page ids, size() → mm }). */
export function openMag({ pxPerMm = 96 / 25.4, pageId, live, onClose }) {
  if (M) return;
  finishMorph?.();
  const root = document.createElement('div');
  root.id = 'mag';
  root.innerHTML = '<canvas></canvas><div class="mag-overlay"></div><div class="mag-foot"><div class="mag-wheel" role="listbox" aria-label="Spreads"></div></div><div class="mag-error" role="alert"></div>';
  document.body.append(root);
  document.querySelector('#stage').classList.add('morphing');
  document.body.classList.add('mag-open');
  M = { root, onClose, alive: true, pxPerMm, live, pageId };
  try {
    build(M, spreadForPage(live.ids(), pageId) ?? 0);
  } catch (e) {
    console.error(e);
    root.querySelector('.mag-error').textContent = "couldn't bind the zine: " + e.message;
  }
  // The first render establishes the projected spine and the actual page bounds.
  const deadline = performance.now() + 650;
  requestAnimationFrame(function reveal(now) {
    if (M?.root !== root) return;
    if (M.ready && !M.ready() && now < deadline) return requestAnimationFrame(reveal);
    root.classList.add('in');
    morph(M, true);
  });
}

export function closeMag() {
  if (!M) return;
  finishMorph?.();
  const m = M;
  M = null;
  m.alive = false;
  cancelAnimationFrame(m.raf);
  m.cleanup?.();
  document.body.classList.remove('mag-open');
  m.onClose?.();
  m.root.style.pointerEvents = 'none';
  morph(m, false);
}

/** The editor's zoom changed (−, 1:1, +): the booklet grows or shrinks to match. */
export function magScale(pxPerMm) {
  if (!M || !(pxPerMm > 0)) return;
  M.pxPerMm = pxPerMm;
  M.rescale?.();
}

/** Someone moved their cursor (or came, or left): the cursors on the paper follow. */
export function magPeers() {
  M?.peersChanged?.();
}

/** Someone changed a page (by id; null: pages were added, removed or moved): its paper is drawn again. */
export function magPageChanged(id) {
  M?.pageChanged?.(id);
}


// --- paper grain: a little noise as a bump map, so the light catches the paper
function grain() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const img = g.createImageData(256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 128 + (Math.random() - 0.5) * 60;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 4);
  return t;
}

function build(m, startSpread = 0) {
  // a newer build (pages were added or removed) makes this one stop: its timers and pictures quit
  const gen = (m.gen = (m.gen || 0) + 1);
  const alive = () => m.alive && m.gen === gen;
  const { w: W, h: H } = m.live.size();
  const ids = m.live.ids();
  const n = bookletPages(ids.length);
  let order = readingOrder(ids.length);
  const L = n / 2; // leaves
  let needed = true; // a frame is already asked for (see need); true until the scene is ready to draw

  // --- renderer, scene, light
  const canvas = m.root.querySelector('canvas');
  const renderer = (m.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })); // see-through: the editor's background shows
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // soft edges from shadow.radius
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps paper white
  renderer.toneMappingExposure = 1.3;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(18, 1, 5, 8000); // narrow: little perspective, so the size matches the editor's

  scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2a30, 1.25)); 
  const key = new THREE.DirectionalLight(0xffffff, 2.6) // neutral white: the paper stays white;
  key.position.set(-140, 320, 180);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -170, right: 170, top: 170, bottom: -170, near: 50, far: 900 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.25;
  key.shadow.radius = 6;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.35);
  fill.position.set(200, 120, -100);
  scene.add(fill);

  // the table: invisible, it only catches the booklet's shadow (the editor's background shows through)
  const table = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), new THREE.ShadowMaterial({ opacity: 0.6 }));
  table.rotation.x = -Math.PI / 2;
  table.receiveShadow = true;
  scene.add(table);
  // the booklet: leaves and staples
  const book = new THREE.Group();
  scene.add(book);

  // --- the leaves
  const bump = grain();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  // every page starts with a white picture: its shader is then the one it keeps (compiled ahead, see below)
  const white = document.createElement('canvas');
  white.width = white.height = 2;
  white.getContext('2d').fillStyle = '#fff';
  white.getContext('2d').fillRect(0, 0, 2, 2);
  const blank = new THREE.CanvasTexture(white);
  blank.colorSpace = THREE.SRGBColorSpace;
  const paper = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0, bumpMap: bump, bumpScale: 0.18, map: blank });
  const disposables = (m.disposables = [bump, blank, table.geometry, table.material]);
  const leaves = [];
  for (let k = 0; k < L; k++) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array((SEG + 1) * 2 * 3);
    const uv = new Float32Array((SEG + 1) * 2 * 2);
    const idx = [];
    for (let i = 0; i <= SEG; i++) {
      uv.set([i / SEG, 1, i / SEG, 0], i * 4); // top edge (z = -H/2) is the picture's top
      if (i < SEG) {
        const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, c, b, d);
      }
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const front = new THREE.Mesh(geo, paper());
    const back = new THREE.Mesh(geo, Object.assign(paper(), { side: THREE.BackSide }));
    for (const mesh of [front, back]) {
      mesh.castShadow = mesh.receiveShadow = true;
      book.add(mesh);
    }
    disposables.push(geo, front.material, back.material);
    leaves.push({ k, geo, front, back, angle: 0, from: 0, to: 0, t0: 0, dir: 1, dirty: true });
  }

  // the staples go through every sheet: each page shows the holes at the fold, with a glint of the leg in them.
  // Drawn onto the page's picture; the fold is the picture's left edge on a right-hand page, its right edge on a left one.
  const PX = 11.34; // picture pixels per mm, for a blank page (3× 96 dpi)
  function punched(img, p) {
    const c = document.createElement('canvas');
    c.width = img ? img.width : Math.round(W * PX);
    c.height = img ? img.height : Math.round(H * PX);
    const g = c.getContext('2d');
    if (img) g.drawImage(img, 0, 0);
    else { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
    const px = c.width / W;
    const x = p % 2 ? 0 : c.width, dir = p % 2 ? 1 : -1; // the fold, and which way the page runs from it
    // the gutter: paper curving into the binding gets less light, a soft shade over the inner ~14 mm
    const gw = 14 * px;
    const gutter = g.createLinearGradient(x, 0, x + dir * gw, 0);
    gutter.addColorStop(0, 'rgba(20,18,28,0.1)'); // no darker at the fold itself: no line down the middle
    gutter.addColorStop(0.25, 'rgba(20,18,28,0.07)');
    gutter.addColorStop(0.6, 'rgba(20,18,28,0.02)');
    gutter.addColorStop(1, 'rgba(20,18,28,0)');
    g.fillStyle = gutter;
    g.fillRect(Math.min(x, x + dir * gw), 0, gw, c.height);
    // the outer edges: a faint falloff, as real paper has toward its cut edges
    const ex = p % 2 ? c.width : 0, ew = 4 * px;
    const edge = g.createLinearGradient(ex, 0, ex - dir * ew, 0);
    edge.addColorStop(0, 'rgba(20,18,28,0.06)');
    edge.addColorStop(1, 'rgba(20,18,28,0)');
    g.fillStyle = edge;
    g.fillRect(Math.min(ex, ex - dir * ew), 0, ew, c.height);
    for (const mid of [H / 4, (3 * H) / 4]) for (const leg of [-STAPLE_LEGS, STAPLE_LEGS]) {
      const y = (mid + leg) * px;
      // the hole: a dark dent, a little torn, over the fold
      const r = 0.385 * px;
      const dent = g.createRadialGradient(x, y, 0, x, y, r * 1.9);
      dent.addColorStop(0, 'rgba(0,0,0,0.75)');
      dent.addColorStop(0.45, 'rgba(0,0,0,0.45)');
      dent.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = dent;
      g.beginPath(); g.ellipse(x, y, r * 1.9, r * 2.3, 0, 0, Math.PI * 2); g.fill();
      // the leg in it: a bit of steel catching the light
      const steel = g.createLinearGradient(x, y - r, x, y + r);
      steel.addColorStop(0, '#f2f3f6'); steel.addColorStop(0.5, '#8d9098'); steel.addColorStop(1, '#c9cbd1');
      g.fillStyle = steel;
      g.beginPath(); g.ellipse(x, y, r * 0.75, r * 0.95, 0, 0, Math.PI * 2); g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    if (p % 2 === 0) { tex.wrapS = THREE.RepeatWrapping; tex.repeat.x = -1; tex.offset.x = 1; } // the back: mirrored
    return tex;
  }
  const show = (mat, tex) => { if (mat.map !== blank) mat.map?.dispose(); mat.map = tex; mat.needsUpdate = true; disposables.push(tex); need(); };

  // pictures: page p (1-based) is on leaf floor((p-1)/2), front if odd. Blank pages (padding) stay white.
  m.pics ||= new Map(); // zine page id -> its last picture
  const showing = []; // undefined: not drawn yet, null: blank
  const wantAt = (b, ids) => (order[b - 1] == null ? null : ids[order[b - 1]]);
  for (let b = 1; b <= n; b++) {
    const id = wantAt(b, ids);
    const pic = m.pics.get(id);
    if (id == null || pic) showing[b] = id;
    const leaf = leaves[Math.floor((b - 1) / 2)];
    // Real pages already share the blank texture until their artwork is ready.
    if (pic || id == null) show(b % 2 ? leaf.front.material : leaf.back.material, punched(pic || null, b));
  }
  // pages added or removed: bind it again, at the same spread (or the nearest)
  const rebind = () => {
    const at = spread;
    m.gen++; // the old build stops here
    m.cleanup?.(); cancelAnimationFrame(m.raf); renderer.dispose(); disposables.forEach((d) => d.dispose());
    canvas.replaceWith(canvas.cloneNode()); // a fresh canvas: no old listeners on it
    return build(m, at);
  };
  // --- live: the paper drawn from the editor's own pages, as people change them (see page-picture.js):
  // the open spread first, then the rest, and again whenever a page changes
  const lp = { on: !!m.live, dirty: new Set(), busy: false, failed: 0, last: new Map(), end: 0, cost: 60 };
  const GAP = 700; // ms: one page isn't drawn again sooner than this
  // A turn exposes both sides of the leaf and the paper underneath it.
  function nearby() {
    const pages = [];
    for (let d = 0; d < 10; d++) {
      const left = spread * 2 - d, right = spread * 2 + 1 + d;
      if (left >= 1) pages.push(left);
      if (right <= n) pages.push(right);
    }
    return pages;
  }
  lp.all = () => { for (let b = 1; b <= n; b++) lp.dirty.add(b); pump(); };
  // the pages showing another page than they should (pages moved, or not drawn yet)
  lp.stale = () => {
    const ids = m.live.ids();
    for (let b = 1; b <= n; b++) {
      const id = wantAt(b, ids);
      if (id !== showing[b] || m.pics.get(id)?.width < Math.round(W * livePx())) lp.dirty.add(b);
    }
    pump();
  };
  m.pageChanged = (id) => {
    if (!lp.on) return;
    if (id == null) { // pages added, removed or moved
      clearTimeout(m.restructT);
      m.restructT = setTimeout(() => {
        if (!alive() || !lp.on) return;
        const count = m.live.ids().length;
        if (bookletPages(count) !== n) return rebind();
        order = readingOrder(count);
        where(true);
        lp.stale();
      }, 250);
      return;
    }
    const b = order.indexOf(m.live.ids().indexOf(id)) + 1;
    if (b < 1) return;
    lp.dirty.add(b);
    pump();
    // again a moment later: pictures (dithering) finish drawing after the change itself
    clearTimeout(lp.again?.[b]);
    (lp.again ||= {})[b] = setTimeout(() => { lp.dirty.add(b); pump(); }, 900);
  };
  // live pictures only as sharp as the screen shows them (drawing at print sharpness is what stalls)
  const livePx = () => Math.min(PX, Math.max(4, m.pxPerMm * Math.min(devicePixelRatio || 1, 2) * 1.15));
  // drawing a page blocks the browser for a moment (more on slow machines): while someone flips through
  // (keys, clicks, drags, scrolling), background updates wait until 2.5 s after the last input
  let lastInput = 0, glide;
  const held = () => { clearTimeout(glide); lastInput = performance.now(); };
  addEventListener('keydown', held, true);
  addEventListener('pointerdown', held, true);
  function schedulePump(delay) {
    clearTimeout(lp.timer);
    lp.timer = setTimeout(pump, delay);
  }
  async function pump() {
    clearTimeout(lp.timer);
    if (lp.busy || !lp.on || !alive() || !lp.dirty.size) return;
    // Prepare missing faces ahead of the wheel. Only re-drawing existing artwork can wait.
    const near = nearby();
    const missing = b => showing[b] === undefined && lp.dirty.has(b);
    // During motion prioritize the exposed faces and next two turns, not distant artwork.
    const moving = drag || leaves.some(l => l.moving);
    let b = (moving ? near.slice(0, 10) : near).find(missing);
    if (!moving && b == null) b = [...lp.dirty].find(missing);
    if (b == null) {
      const now = performance.now();
      if (moving) return schedulePump(100);
      const rest = lp.end + 4 * lp.cost - now;
      if (rest > 0) return schedulePump(Math.min(100, rest));
      const refresh = now - lastInput < 2500 ? [spread * 2, spread * 2 + 1] : near;
      b = refresh.find(i => lp.dirty.has(i) && now - (lp.last.get(i) || 0) >= GAP);
      if (b == null) return schedulePump(300);
    }
    lp.dirty.delete(b);
    lp.busy = true;
    const t0 = performance.now();
    try {
      const idx = order[b - 1];
      const node = idx == null ? null : m.live.node(idx);
      if (node) {
        // Cache lightweight turning faces; redraw at screen resolution once settled.
        const full = livePx();
        const preview = showing[b] === undefined && b !== spread * 2 && b !== spread * 2 + 1;
        const px = preview ? 4 : full;
        const pic = await pagePicture(node, { w: W, h: H, px });
        if (!alive()) return;
        m.pics.set(m.live.ids()[idx], pic);
        showing[b] = m.live.ids()[idx];
        if (px < full) lp.dirty.add(b);
        const leaf = leaves[Math.floor((b - 1) / 2)];
        show(b % 2 ? leaf.front.material : leaf.back.material, punched(pic, b));
        lp.failed = 0;
        m.root.dataset.live = String((+m.root.dataset.live || 0) + 1); // how many pages were drawn live (for checking)
      }
    } catch (e) {
      console.warn('[mag] could not draw a page:', e);
      if (++lp.failed >= 3) {
        lp.on = false;
        m.root.querySelector('.mag-error').textContent = "couldn't draw the pages";
      }
    } finally {
      lp.last.set(b, performance.now());
      lp.end = performance.now();
      lp.cost = lp.cost * 0.6 + Math.min(1500, lp.end - t0) * 0.4; // the first one also fetches the styles: capped
      lp.busy = false;
      if (alive()) schedulePump(0);
    }
  }

  // --- shape: the leaf's centre line, bent while it turns, rising from the spine to its place in the stack
  const restRight = (k) => BASE + (L - k) * T; // on the right, the leaf with the lowest k is on top
  const restLeft = (k) => BASE + (k + 1) * T;
  const spineY = BASE + (L * T) / 2;
  const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  function shape(leaf) {
    const th = leaf.angle;
    const f = th / Math.PI;
    const h = restRight(leaf.k) * (1 - f) + restLeft(leaf.k) * f;
    const y0 = spineY + (h - spineY) * 0.03; // the same order at the spine as in the stack: nothing crosses
    const lift = Math.sin(th);
    // the curl of a turning leaf: none while it lies (or rests risen) on either side
    const turning = Math.max(0, (lift - Math.sin(RISE)) / (1 - Math.sin(RISE))); // resting leaves are all at RISE or flatter
    const pos = leaf.geo.attributes.position.array;
    let x = 0, y = y0;
    const ds = W / SEG;
    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG;
      if (i > 0) {
        const uu = u - 0.5 / SEG;
        const phi = th - leaf.dir * CURL * turning * Math.pow(uu, 1.6) - leaf.g * Math.cos(th) * Math.pow(uu, 1.3);
        x += Math.cos(phi) * ds;
        y += Math.sin(phi) * ds;
      }
      const yy = y + (h - y0) * smooth((u * W) / GUTTER) * (1 - lift);
      pos.set([x, yy, -H / 2, x, yy, H / 2], i * 6);
    }
    leaf.geo.attributes.position.needsUpdate = true;
    leaf.geo.computeVertexNormals();
    leaf.geo.computeBoundingSphere();
  }

  // --- the staples, in the middle spread's fold
  const steel = new THREE.MeshStandardMaterial({ color: 0xd8dade, metalness: 0.7, roughness: 0.3, emissive: 0x4a4a50 });
  const crownGeo = new THREE.BoxGeometry(0.5, 0.25, 8.4);
  disposables.push(steel, crownGeo);
  const staples = [-H / 4, H / 4].map((z) => {
    const crown = new THREE.Mesh(crownGeo, steel);
    crown.position.set(0, spineY + 0.25, z);
    crown.castShadow = true;
    book.add(crown);
    return crown;
  });
  // outside, while the booklet is closed: a wire staple's crown lying along the fold, its rounded corners
  // turning in through the paper where the legs go
  const wire = (() => {
    const h = STAPLE_LEGS, r = 0.5, out = -0.24, y = spineY;
    const v = (x, z) => new THREE.Vector3(x, y, z);
    const path = new THREE.CurvePath();
    path.add(new THREE.LineCurve3(v(1.2, -h), v(r * 0.2, -h)));
    path.add(new THREE.QuadraticBezierCurve3(v(r * 0.2, -h), v(out, -h), v(out, -h + r)));
    path.add(new THREE.LineCurve3(v(out, -h + r), v(out, h - r)));
    path.add(new THREE.QuadraticBezierCurve3(v(out, h - r), v(out, h), v(r * 0.2, h)));
    path.add(new THREE.LineCurve3(v(r * 0.2, h), v(1.2, h)));
    return new THREE.TubeGeometry(path, 48, 0.16, 8, false);
  })();
  const shiny = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, metalness: 0.85, roughness: 0.22, emissive: 0x3a3a40 });
  disposables.push(wire, shiny);
  const outside = [-H / 4, H / 4].map((z) => {
    const crown = new THREE.Mesh(wire, shiny);
    crown.position.z = z;
    crown.castShadow = true;
    book.add(crown);
    return crown;
  });
  // inside only the middle spread shows them (elsewhere: the holes on the pages, see punched)
  const stapled = () => {
    const still = !leaves.some((l) => l.moving);
    for (const c of staples) c.visible = spread === L / 2 && still;
    for (const c of outside) {
      c.visible = (spread === 0 || spread === L) && still;
      c.scale.x = spread === L ? -1 : 1; // the fold's outside: left of the pages on the cover, right on the back
    }
  };

  // --- turning
  // closed (on the cover, or the back cover) the booklet lies flat; open, every leaf rests risen and sagging
  let spread = Math.max(0, Math.min(L, startSpread));
  const isOpen = (s) => s > 0 && s < L;
  // open: the two showing pages rise most, every leaf under them a little flatter, fanned like a held booklet
  const fan = (d) => Math.max(FLOOR, RISE - FAN * d);
  const puff = (d) => Math.min(PUFF_MAX, PUFF * d); // d: leaves under this one
  const restAngle = (k, s) =>
    k < s ? Math.PI - (isOpen(s) ? fan(depth(k, s)) : puff(k)) : isOpen(s) ? fan(depth(k, s)) : puff(L - 1 - k);
  // each leaf sags in proportion to its rise, so the flatter ones under never bend into the table
  const depth = (k, s) => (k < s ? s - 1 - k : k - s);
  const restSag = (s, k) => (isOpen(s) ? (SAG * fan(depth(k, s))) / RISE : 0);
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  for (const leaf of leaves) {
    leaf.angle = leaf.from = leaf.to = restAngle(leaf.k, spread);
    leaf.g = leaf.gFrom = leaf.gTo = restSag(spread, leaf.k);
    shape(leaf);
  }
  const animate = (leaf, to, dir, ms = FLIP_MS, g = restSag(spread, leaf.k)) => {
    leaf.from = leaf.angle;
    leaf.to = to;
    leaf.gFrom = leaf.g;
    leaf.gTo = g;
    leaf.dir = dir;
    leaf.t0 = performance.now();
    leaf.elapsed = 0;
    leaf.ms = ms * Math.max(0.35, Math.abs(to - leaf.angle) / Math.PI);
    leaf.moving = true;
    need();
  };
  let turnRate = 1;
  const go = (s, rate = 1) => {
    clearTimeout(glide);
    // past either end the closed booklet turns over: back from the front cover shows the back cover, and on
    s = s < 0 ? L : s > L ? 0 : s;
    if (s === spread) return;
    const dir = s > spread ? 1 : -1;
    turnRate = rate;
    for (const leaf of leaves) {
      const to = restAngle(leaf.k, s), g = restSag(s, leaf.k);
      // A neighbouring sheet joining the turn must not restart one already in flight.
      if (rate > 1 && leaf.moving && (leaf.k < spread) === (leaf.k < s)) {
        leaf.to = to;
        leaf.gTo = g;
      } else if (leaf.to !== to || leaf.gTo !== g || (leaf.angle !== to && !leaf.moving)) {
        animate(leaf, to, dir, FLIP_MS, g);
      }
    }
    spread = s;
    if (!lp.busy && lp.dirty.size) schedulePump(0);
    where();
    need();
  };

  m.goToPage = (id) => {
    const ids = m.live.ids();
    const target = spreadForPage(ids, id);
    if (target == null) return;
    // A participant can be on a new spread before the debounced rebind runs.
    if (bookletPages(ids.length) !== n) {
      rebind();
      return m.goToPage(id);
    }
    go(target);
  };

  // --- camera: orbits a target that follows the open spread
  // the same scale as the editor: at the booklet, one mm is as many pixels as on the editor's pages (true size at 1:1)
  const POL = 0.3; // looking down at it, a little from the front
  const view = { az: 0, pol: POL, dist: 0, tx: 0, ty: 0 };
  const fitDist = () => {
    const vfov = (camera.fov * Math.PI) / 180;
    return canvas.clientHeight / (2 * Math.tan(vfov / 2) * m.pxPerMm);
  };
  // the editor's size, measured where the booklet is closest (and so biggest): its front edge, at the table
  const scaleDist = () => {
    let d = fitDist();
    const save = view.dist;
    for (let i = 0; i < 3; i++) {
      view.dist = d;
      placeCamera();
      camera.updateMatrixWorld();
      const a = new THREE.Vector3(view.tx - W / 2, BASE, H / 2).project(camera);
      const b = new THREE.Vector3(view.tx + W / 2, BASE, H / 2).project(camera);
      const px = (Math.abs(b.x - a.x) / 2) * canvas.clientWidth;
      if (!px) break;
      d *= px / (W * m.pxPerMm);
    }
    view.dist = save;
    return d;
  };
  const reset = () => { view.az = 0; view.pol = POL; view.dist = scaleDist(); need(); };
  m.rescale = () => { view.dist = scaleDist(); need(); }; // the look-around angle stays
  const targetX = () => (spread === 0 ? W / 2 : spread === L ? -W / 2 : 0);
  view.tx = targetX();
  const placeCamera = () => {
    const d = view.dist;
    camera.position.set(view.tx + d * Math.sin(view.pol) * Math.sin(view.az), d * Math.cos(view.pol), d * Math.sin(view.pol) * Math.cos(view.az));
    camera.lookAt(view.tx, 0, 0);
  };

  const resize = () => {
    const w = m.root.clientWidth, h = m.root.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    if (!view.user) view.dist = scaleDist();
    need();
  };

  // --- what's open, at the bottom: a picker wheel lying on its side, like iOS's date picker. Every spread is on
  // it; the open one faces you in the middle, the ones before curve away to the left, the ones after to the right.
  // It turns as the pages turn; click one to go there, or scroll it sideways.
  const pad = (p) => String(p).padStart(3, '0');
  const real = (b) => (order[b - 1] == null ? '<span class="mag-blank">███</span>' : pad(order[b - 1] - 1)); // a blank page: as wide as a number // inside pages from 001 (pageNumber in core.js)
  const label = (s) => (s === 0 || s === L ? '000' : `${real(s * 2)} ${real(s * 2 + 1)}`); // the cover counts as 000
  const oldWheel = m.root.querySelector('.mag-wheel');
  const wheel = oldWheel.cloneNode(false); // empty, without the last build's items and listeners
  oldWheel.replaceWith(wheel);
  const items = Array.from({ length: L + 1 }, (_, s) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mag-item';
    b.setAttribute('role', 'option');
    b.onclick = () => go(s);
    wheel.append(b);
    return b;
  });
  // laid out flat, side by side, each one as wide as it is: away from the middle they get smaller and fainter,
  // but never run into each other
  let width;
  function where(relabel = false) {
    if (relabel) {
      items.forEach((b, s) => { b.innerHTML = label(s); });
      width = items.map(b => b.offsetWidth);
    }
    const half = wheel.clientWidth / 2;
    const x = [];
    x[spread] = 0;
    for (let s = spread + 1; s <= L; s++) x[s] = x[s - 1] + wheelStep(s - spread, width[s - 1], width[s]);
    for (let s = spread - 1; s >= 0; s--) x[s] = x[s + 1] - wheelStep(spread - s, width[s + 1], width[s]);
    items.forEach((b, s) => {
      b.classList.toggle('on', s === spread);
      b.setAttribute('aria-selected', String(s === spread));
      const k = wheelScale(s - spread);
      const seen = Math.abs(x[s]) < half;
      b.style.transform = `translateX(-50%) translateX(${x[s].toFixed(1)}px) scale(${k.toFixed(3)})`;
      b.style.opacity = seen ? Math.max(0, 1 - Math.abs(x[s]) / half).toFixed(3) : '0';
      b.style.visibility = seen ? 'visible' : 'hidden';
    });
  }
  // the first placement without the slide: the numbers start where they belong
  wheel.classList.add('still');
  where(true);
  requestAnimationFrame(() => requestAnimationFrame(() => wheel.classList.remove('still')));
  // Stop at the covers rather than wrapping on momentum.
  let lastTurn = -Infinity;
  const scrub = delta => {
    held();
    const interval = lastInput - lastTurn;
    lastTurn = lastInput;
    const rate = Math.abs(delta) > 1 ? 2.5 : Math.min(3, Math.max(1, 300 / interval));
    go(Math.max(0, Math.min(L, spread + delta)), rate);
  };
  // Carry a fast multi-page flick one more step, never a single turn.
  const coast = velocity => {
    if (Math.abs(velocity) < 0.6 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    glide = setTimeout(() => scrub(Math.sign(velocity)), Math.max(105, 175 / Math.abs(velocity)));
  };
  let lastDelta = -Infinity, lastX = 0, distance = 0, turns = 0, falling = 0;
  let vertical = 0, verticalAt = -Infinity;
  const onWheel = e => {
    if (e.ctrlKey) return;
    e.preventDefault();
    if (drag) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientWidth : 1;
    const x = e.deltaX * unit, y = e.deltaY * unit;
    const dt = e.timeStamp - lastDelta;
    const fresh = dt > 125;
    lastDelta = e.timeStamp;
    if (fresh || x * lastX < 0) {
      clearTimeout(glide);
      distance = turns = falling = vertical = lastX = 0;
    }
    if (Math.abs(x) > Math.abs(y)) {
      // A small intentional swipe turns once. Only sustained travel earns more turns.
      const dx = Math.abs(x);
      falling = dx < Math.abs(lastX) ? falling + 1 : dx > Math.abs(lastX) ? 0 : falling;
      lastX = x;
      if (turns && (falling >= 3 || dx < 2)) return;
      clearTimeout(glide);
      distance += Math.min(dx, 100);
      const threshold = turns === 0 ? 18 : turns === 1 ? 300 : 210;
      if (distance >= threshold) {
        distance -= threshold;
        turns++;
        scrub(Math.sign(x));
      }
      if (turns > 1) coast(x / Math.max(dt, 8));
    } else {
      if ((turns && x) || e.timeStamp - verticalAt < 100) return;
      if (vertical * y < 0) vertical = 0;
      vertical += y;
      if (e.currentTarget !== wheel && Math.abs(vertical) < 10) return;
      if (!vertical) return;
      verticalAt = e.timeStamp;
      scrub(Math.sign(vertical));
      vertical = 0;
    }
  };
  wheel.addEventListener('wheel', onWheel, { passive: false });

  let startX, scrubbed, sampleX, sampleTime, velocity, dragged;
  wheel.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    e.target.setPointerCapture(e.pointerId);
    startX = sampleX = e.clientX;
    sampleTime = e.timeStamp;
    velocity = dragged = 0;
    scrubbed = false;
  };
  wheel.onpointermove = e => {
    if (startX == null || !e.isPrimary || !e.buttons) return;
    velocity = (sampleX - e.clientX) / Math.max(8, e.timeStamp - sampleTime);
    sampleX = e.clientX;
    sampleTime = e.timeStamp;
    const steps = Math.trunc((startX - e.clientX) / 28);
    if (!steps) return;
    scrubbed = true;
    dragged = steps * dragged < 0 ? steps : dragged + steps;
    startX -= steps * 28;
    scrub(steps);
  };
  wheel.onpointerup = wheel.onpointercancel = e => {
    if (e.type === 'pointerup' && Math.abs(dragged) > 1 && dragged * velocity > 0 && e.timeStamp - sampleTime < 70) coast(velocity);
    startX = null;
  };
  wheel.addEventListener('click', e => {
    if (scrubbed && e.detail) e.stopPropagation();
  }, true);

  // --- input: left-drag turns the top leaf, a click turns one, right-drag orbits
  // where left turns into right: the spine of an open booklet, the middle of a closed one
  const spineScreenX = () => {
    const v = new THREE.Vector3(targetX(), spineY, 0).project(camera);
    return ((v.x + 1) / 2) * canvas.clientWidth;
  };
  const pagePx = () => {
    const a = new THREE.Vector3(0, spineY, 0).project(camera), b = new THREE.Vector3(W, spineY, 0).project(camera);
    return Math.max(40, Math.abs(b.x - a.x) / 2 * canvas.clientWidth);
  };
  let drag = null;
  const onDown = (e) => {
    if (e.button === 2 || (e.button === 0 && e.shiftKey)) {
      drag = { orbit: true, x: e.clientX, y: e.clientY, az: view.az, pol: view.pol };
      canvas.classList.add('orbit');
    } else if (e.button === 0) {
      drag = { x: e.clientX, y: e.clientY, t: performance.now(), leaf: null, side: e.clientX - canvas.getBoundingClientRect().left > spineScreenX() ? 1 : -1, px: pagePx(), vx: 0, lx: e.clientX, lt: performance.now() };
    } else return;
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  // the arrow cursor says which way a click turns: back over the left half, forward over the right
  const side = (e) => (e.clientX - canvas.getBoundingClientRect().left > spineScreenX() ? 1 : -1);
  const onMove = (e) => {
    if (!drag) canvas.classList.toggle('prev', side(e) < 0);
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (drag.orbit) {
      view.az = drag.az - dx * 0.006;
      view.pol = Math.max(0.05, Math.min(1.35, drag.pol - dy * 0.005));
      view.user = true;
      return need();
    }
    const now = performance.now();
    drag.vx = (e.clientX - drag.lx) / Math.max(1, now - drag.lt);
    drag.lx = e.clientX;
    drag.lt = now;
    if (!drag.leaf && Math.abs(dx) > 6) {
      // dragging left lifts the top right leaf, dragging right the top left one
      const k = dx < 0 ? spread : spread - 1;
      if (k < 0 || k >= L) return;
      drag.leaf = leaves[k];
      drag.toLeft = dx < 0;
      drag.leaf.moving = false;
      // from where it rests now to where it rests once turned
      drag.from = restAngle(k, spread);
      drag.to = restAngle(k, spread + (drag.toLeft ? 1 : -1));
    }
    if (drag.leaf) {
      const f = (drag.f = Math.max(0, Math.min(1, (drag.toLeft ? -dx : dx) / (drag.px * 2))));
      drag.leaf.angle = drag.from + (drag.to - drag.from) * f;
      drag.leaf.dir = drag.toLeft ? 1 : -1;
      drag.leaf.dirty = true;
      need();
    }
  };
  const onUp = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    canvas.classList.remove('orbit');
    if (d.orbit) return;
    if (d.leaf) {
      const flick = d.toLeft ? -d.vx : d.vx;
      const turn = (d.f || 0) > 0.5 || flick > 0.5;
      if (turn) {
        d.leaf.to = NaN; // go() moves it on from where it was let go (and the others to their new rest)
        go(spread + (d.toLeft ? 1 : -1));
      } else {
        turnRate = 1;
        animate(d.leaf, restAngle(d.leaf.k, spread), d.toLeft ? -1 : 1);
      }
      return;
    }
    if (Math.abs(e.clientX - d.x) < 6 && Math.abs(e.clientY - d.y) < 6) go(spread + d.side); // a click: that side's page turns
  };
  const onKey = (e) => {
    if (e.target.closest?.('input, textarea, [contenteditable]')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') go(spread + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(spread - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(L);
    else if (e.key === 'Escape') closeMag();
    else return;
    // a toolbar button clicked last keeps the focus: turning pages by key would show its ring, so it lets go
    if (document.activeElement?.closest?.('#bar')) document.activeElement.blur();
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('dblclick', () => { view.user = false; reset(); });
  addEventListener('keydown', onKey, true);
  addEventListener('resize', resize);
  m.cleanup = () => {
    clearTimeout(glide);
    clearTimeout(lp.timer);
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', resize);
    removeEventListener('keydown', held, true);
    removeEventListener('pointerdown', held, true);
  };

  // --- drawing: only while something moves (`needed` is declared at the top of build: pictures may ask early)
  function need() {
    if (needed || !alive()) return;
    needed = true;
    m.raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    needed = false;
    let busy = false;
    for (const leaf of leaves) {
      if (leaf.moving) {
        leaf.elapsed += Math.max(0, now - leaf.t0) * turnRate;
        leaf.t0 = now;
        const t = Math.min(1, leaf.elapsed / leaf.ms);
        leaf.angle = leaf.from + (leaf.to - leaf.from) * ease(t);
        leaf.g = leaf.gFrom + (leaf.gTo - leaf.gFrom) * ease(t);
        if (t >= 1) leaf.moving = false;
        else busy = true;
        leaf.dirty = true;
      }
      if (leaf.dirty) { shape(leaf); leaf.dirty = false; }
    }
    stapled();
    // follow the spread
    const tx = targetX();
    if (Math.abs(view.tx - tx) > 0.05) { view.tx += (tx - view.tx) * (1 - 0.92 ** turnRate); busy = true; } else view.tx = tx;
    placeCamera();
    renderer.render(scene, camera);
    placeOverlay();
    if (busy || drag) need();
  }

  const layer = m.root.querySelector('.mag-overlay');
  layer.replaceChildren();
  const at = new THREE.Vector3();
  // booklet page b, point (x, y) in mm → a point on screen; null if that page isn't facing up and open
  function onPaper(b, x, y) {
    if (b !== spread * 2 && b !== spread * 2 + 1) return null;
    const leaf = leaves[Math.floor((b - 1) / 2)];
    if (!leaf || leaf.moving || leaves.some((l) => l.moving)) return null;
    const front = b % 2 === 1;
    const u = Math.max(0, Math.min(1, front ? x / W : 1 - x / W)); // the back's picture is mirrored
    const f = u * SEG, i = Math.min(SEG - 1, Math.floor(f)), t = f - i;
    const p = leaf.geo.attributes.position.array;
    const lerp = (j) => p[i * 6 + j] + (p[(i + 1) * 6 + j] - p[i * 6 + j]) * t;
    at.set(lerp(0), lerp(1) + 0.05, -H / 2 + Math.max(0, Math.min(H, y)));
    at.project(camera);
    if (at.z > 1) return null;
    return [((at.x + 1) / 2) * canvas.clientWidth, ((1 - at.y) / 2) * canvas.clientHeight];
  }
  m.ready = () => [spread * 2, spread * 2 + 1].every(b => b < 1 || b > n || showing[b] !== undefined);
  m.paper = side => {
    // Exit always returns to the editor spread we left, even after turning pages.
    const original = spreadForPage(m.live.ids(), m.pageId);
    if (original == null) return;
    const index = order[original * 2 + (side < 0 ? -1 : 0)];
    if (index == null) return;
    const slot = m.live.node(index)?.closest('.slot');
    const b = Math.max(1, Math.min(n, spread * 2 + (side > 0 ? 1 : 0)));
    if (!slot || leaves.some(l => l.moving)) return;
    const rect = slot.getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    const pos = leaves[Math.floor((b - 1) / 2)].geo.attributes.position;
    // Keep clip-space w: the far edge must shrink by the same amount as the WebGL page.
    const corner = (right, bottom) => {
      const i = (right === (b % 2 === 1) ? SEG * 2 : 0) + Number(bottom);
      const v = new THREE.Vector4(pos.getX(i), pos.getY(i), pos.getZ(i), 1)
        .applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
      v.x = (v.x + v.w) * canvas.clientWidth / 2 - cx * v.w;
      v.y = (v.w - v.y) * canvas.clientHeight / 2 - cy * v.w;
      return v;
    };
    const a = corner(false, false), right = corner(true, false), bottom = corner(false, true);
    const center = right.clone().add(bottom).multiplyScalar(.5);
    const x = right.sub(a).divideScalar(rect.width * center.w);
    const y = bottom.sub(a).divideScalar(rect.height * center.w);
    center.divideScalar(center.w);
    const transform = `matrix3d(${x.x},${x.y},0,${x.w},${y.x},${y.y},0,${y.w},0,0,1,0,${center.x},${center.y},0,1)`;
    return { slot, transform };
  };
  function placeOverlay() {
    if (!m.live?.overlay) return;
    const ids = m.live.ids();
    m.live.overlay(layer, (page, x, y) => {
      const zi = ids.indexOf(page);
      const b = zi < 0 ? 0 : order.indexOf(zi) + 1;
      return b ? onPaper(b, x, y) : null;
    });
  }
  m.peersChanged = placeOverlay;
  resize();
  reset();
  needed = false;
  need();
  lp.stale();
}
