// Magazine mode: the finished zine as a stapled booklet in 3D, to flip through. The pictures of the pages
// come from the server (server/mag.js: the print renderer, so it looks exactly like the print); three.js
// bends the paper. Loaded only when the mode is first opened.
//
// The booklet: leaves hinged at the spine (x = 0), lying on a table (the y = 0 plane), the spine along z.
// Leaf k carries page 2k+1 on its front and 2k+2 on its back. At spread s, leaves 0..s-1 lie on the left.

import * as THREE from '/vendor/three/three.module.js';
import { bookletPages, readingOrder } from './booklet-info.js';
import { pagePicture } from './page-picture.js';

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

/** Opens the magazine closed, the front cover up. `live`: the editor's pages, to draw the paper from as they
 *  change ({ node(zineIndex) → its .page, ids() → the zine's page ids }); without it, the server's pictures only. */
export async function openMag({ zineId, pxPerMm = 96 / 25.4, live = null, onClose }) {
  if (M) return;
  // the editor may already show the loading screen (while this code loaded): it carries on from there
  let root = document.querySelector('#mag.pre');
  if (root) root.classList.remove('pre');
  else {
    root = document.createElement('div');
    root.id = 'mag';
    root.innerHTML = '<div class="mag-load"><div class="mag-spin"></div><span class="mag-pct">0%</span></div>';
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add('in'));
  }
  root.insertAdjacentHTML('afterbegin', '<canvas></canvas><div class="mag-cursors"></div>');
  root.insertAdjacentHTML('beforeend', '<div class="mag-foot"><div class="mag-wheel" role="listbox" aria-label="Spreads"></div></div>');
  document.body.classList.add('mag-open');
  M = { root, onClose, alive: true, zineId, pxPerMm, live };
  try {
    // the loading screen gets painted first: what follows (3D setup) holds the browser up for a moment
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    await build(M, zineId, 0);
  } catch (e) {
    console.error(e);
    root.querySelector('.mag-pct').textContent = `couldn't bind the zine: ${e.message}`;
    root.querySelector('.mag-spin')?.remove();
  }
}

export function closeMag() {
  if (!M) return;
  const m = M;
  M = null;
  m.alive = false;
  cancelAnimationFrame(m.raf);
  m.cleanup?.();
  document.body.classList.remove('mag-open');
  m.root.classList.remove('in');
  setTimeout(() => {
    m.renderer?.dispose();
    m.disposables?.forEach((d) => d.dispose());
    m.root.remove();
  }, 260);
  m.onClose?.();
}

/** The zine changed: fetch the pictures again (only changed pages get new ones). */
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

export function magChanged() {
  if (!M?.ready) return;
  clearTimeout(M.refreshTimer);
  const wait = Math.max(3000, 15000 - (Date.now() - (M.lastRefresh || 0)));
  M.refreshTimer = setTimeout(() => M?.refresh?.(), wait);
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

async function build(m, zineId, startSpread = 0, quick = false) {
  // a newer build (pages were added or removed) makes this one stop: its timers and pictures quit
  const gen = (m.gen = (m.gen || 0) + 1);
  const alive = () => m.alive && m.gen === gen;
  // quick: a rebuild after pages came or went (the loading screen is long gone): no waiting for the server's
  // pictures, the pages it has drawn live already are shown at once and the rest drawn live. Opening, every
  // page gets the server's picture first (all of them there when the booklet shows), live drawing after that.
  const opening = !quick;
  const fast = quick;
  // loading, in percent: the server rendering the pages (up to 80 %, if it has any to render), then the pictures arriving
  // The number shown creeps toward the next step while a step takes its time, so it never sits still.
  const prog = { shown: 0, at: 0, next: 4 };
  const pct = (at, next = at) => { prog.at = Math.max(prog.at, at); prog.next = Math.max(prog.at, next); };
  const tick = !opening ? 0 : setInterval(() => {
    const el = m.root.querySelector('.mag-pct');
    if (!alive() || !el) return clearInterval(tick);
    const goal = prog.shown < prog.at ? prog.at : prog.at + (prog.next - prog.at) * 0.9;
    // behind: catch up (quickly once everything is there); else creep toward the next step
    const catchUp = prog.done ? Math.max(4, (prog.at - prog.shown) * 0.5) : Math.max(1, (prog.at - prog.shown) * 0.35);
    prog.shown += prog.shown < prog.at ? catchUp : (goal - prog.shown) * 0.02;
    prog.shown = Math.min(prog.shown, 100);
    el.textContent = `${Math.floor(prog.shown)}%`;
    // all there and the number has reached 100 %: show it a moment, then the booklet
    if (prog.done && prog.shown >= 100) {
      clearInterval(tick);
      setTimeout(() => m.root.querySelector('.mag-load')?.classList.add('gone'), 180);
    }
  }, 40);
  m.tick = tick;
  let rendering = false;
  // quick: the live editor already has every page, so no waiting for the server's pictures (see rebind)
  const poll = fast ? 0 : setInterval(async () => {
    const p = await fetch(`/api/mag/${encodeURIComponent(zineId)}/progress`).then((r) => r.json()).catch(() => null);
    if (p?.total && alive()) { rendering = true; pct((80 * p.done) / p.total, (80 * (p.done + 1)) / p.total); }
  }, 250);
  let man;
  if (fast) man = { ...(m.size || m.live.size()), pages: m.live.ids().map(() => null) };
  else {
    const r = await fetch(`/api/mag/${encodeURIComponent(zineId)}`).finally(() => clearInterval(poll));
    pct(rendering ? 80 : 0);
    man = await r.json();
    if (!r.ok) throw new Error(man.error || r.status);
  }
  if (!alive()) return;
  const W = man.w, H = man.h;
  m.size = { w: W, h: H };
  const n = bookletPages(man.pages.length);
  // booklet page b shows zine page order[b - 1]: the front cover, the inside in order, the back cover (page 2)
  let order = readingOrder(man.pages.length);
  const urlAt = (pages, b) => (order[b - 1] == null ? null : pages[order[b - 1]]);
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
  const loader = new THREE.TextureLoader();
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
  const PX = 11.34; // picture pixels per mm (the server renders at 3× 96 dpi)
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
  const urls = [];
  const setPicture = (p, url, onShown) => {
    if (urls[p] === url) return;
    // the zine page it is of: kept for a rebuild (pages added or removed), which shows it again at once
    const pid = m.live && order[p - 1] != null ? m.live.ids()[order[p - 1]] : null;
    urls[p] = url;
    const leaf = leaves[Math.floor((p - 1) / 2)];
    const mat = p % 2 ? leaf.front.material : leaf.back.material;
    if (!url) return show(mat, punched(null, p));
    // every picture counts for the loading percentage once it's done, however it ended (loaded, failed, or
    // replaced by a newer one meanwhile), so the loading screen never waits on one that won't come
    const done = () => { m.loaded = (m.loaded || 0) + 1; };
    loader.load(url, (tex) => {
      done();
      if (!alive() || urls[p] !== url) return tex.dispose();
      show(mat, punched(tex.image, p));
      if (pid && !m.pics?.has(pid)) (m.pics ||= new Map()).set(pid, tex.image);
      tex.dispose();
      onShown?.();
    }, undefined, done);
  };
  for (let b = 1; b <= n; b++) setPicture(b, urlAt(man.pages, b));
  // pages already drawn live (before pages were added or removed): shown at once, at their new places
  m.pics ||= new Map(); // zine page id -> its last picture (drawn live, or the server's)
  // which zine page each booklet page shows now (null: blank): live drawing redraws only what changed, as a
  // redraw of an unchanged page would swap a picture for a near-identical one, and that shows as a flicker
  const showing = [];
  const wantAt = (b, ids) => (order[b - 1] == null ? null : ids[order[b - 1]]);
  if (m.live) {
    const ids = m.live.ids();
    for (let b = 1; b <= n; b++) {
      const id = wantAt(b, ids);
      if (!fast || id == null) showing[b] = id; // the server's pictures are of the zine as it is now
      const pic = id == null ? null : m.pics.get(id);
      if (!pic) continue;
      showing[b] = id;
      urls[b] = 'live';
      const leaf = leaves[Math.floor((b - 1) / 2)];
      show(b % 2 ? leaf.front.material : leaf.back.material, punched(pic, b));
    }
  }
  // pages added or removed: bind it again, at the same spread (or the nearest)
  const rebind = (fast) => {
    const at = spread;
    m.gen++; // the old build stops here
    m.cleanup?.(); cancelAnimationFrame(m.raf); renderer.dispose(); disposables.forEach((d) => d.dispose());
    canvas.replaceWith(canvas.cloneNode()); // a fresh canvas: no old listeners on it
    return build(m, zineId, at, fast);
  };
  m.refresh = async () => {
    m.lastRefresh = Date.now();
    const r = await fetch(`/api/mag/${encodeURIComponent(zineId)}`).catch(() => null);
    const next = r?.ok ? await r.json() : null;
    if (!alive() || !next || lp.on) return; // live: the editor's pages draw the paper (see m.pageChanged)
    if (bookletPages(next.pages.length) !== n) return rebind(false);
    order = readingOrder(next.pages.length);
    for (let b = 1; b <= n; b++) setPicture(b, urlAt(next.pages, b));
  };
  m.lastRefresh = Date.now();

  // --- live: the paper drawn from the editor's own pages, as people change them (see page-picture.js). The
  // server's pictures are the first look; then every page is drawn live, the open spread first, and again
  // whenever it changes. Should the browser refuse to draw pages this way, the server's pictures stay.
  const lp = { on: !!m.live, dirty: new Set(), busy: false, failed: 0, last: new Map(), end: 0, cost: 60 };
  const GAP = 700; // ms: one page isn't drawn again sooner than this
  const near = () => { const l = spread * 2, r = l + 1; return [l, r, l - 1, r + 1, l - 2, r + 2].filter((b) => b >= 1 && b <= n); };
  lp.all = () => { for (let b = 1; b <= n; b++) lp.dirty.add(b); pump(); };
  // the pages showing another page than they should (pages moved, or not drawn yet)
  lp.stale = () => {
    const ids = m.live.ids();
    for (let b = 1; b <= n; b++) if (wantAt(b, ids) !== showing[b]) lp.dirty.add(b);
    pump();
  };
  m.pageChanged = (id) => {
    if (!lp.on) return;
    if (id == null) { // pages added, removed or moved
      clearTimeout(m.restructT);
      m.restructT = setTimeout(() => {
        if (!alive() || !lp.on) return;
        const count = m.live.ids().length;
        if (bookletPages(count) !== n) return rebind(true);
        order = readingOrder(count);
        where();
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
  // (keys, clicks, drags), the paper waits, and catches up 2.5 s after the last of them
  let lastInput = 0;
  const held = () => { lastInput = performance.now(); };
  addEventListener('keydown', held, true);
  addEventListener('pointerdown', held, true);
  async function pump() {
    if (lp.busy || !lp.on || !alive() || !lp.dirty.size) return;
    // drawing a page holds up the browser for a moment: never while a page turns or is dragged
    if (drag || leaves.some((l) => l.moving) || performance.now() - lastInput < 2500) return setTimeout(pump, 150);
    // a budget: after a drawing that took d ms, at least 4·d ms for everything else (≤ 20 % of the time)
    const now = performance.now();
    const rest = lp.end + 4 * lp.cost - now;
    if (rest > 0) return setTimeout(pump, rest);
    // the open spread and its neighbours first; further off only pages showing nothing yet (white, after a
    // rebuild): edits there wait until you get near them
    const ready = (b) => now - (lp.last.get(b) || 0) >= GAP;
    const b = near().find((x) => lp.dirty.has(x) && ready(x)) ?? [...lp.dirty].find((x) => showing[x] === undefined && ready(x));
    if (b == null) return setTimeout(pump, 300);
    lp.dirty.delete(b);
    lp.busy = true;
    const t0 = performance.now();
    try {
      const idx = order[b - 1];
      const node = idx == null ? null : m.live.node(idx);
      if (node) {
        const pic = await pagePicture(node, { w: W, h: H, px: livePx() });
        if (!alive()) return;
        m.pics.set(m.live.ids()[idx], pic);
        showing[b] = m.live.ids()[idx];
        urls[b] = 'live'; // a server picture still on its way doesn't replace this one
        const leaf = leaves[Math.floor((b - 1) / 2)];
        show(b % 2 ? leaf.front.material : leaf.back.material, punched(pic, b));
        lp.failed = 0;
        m.root.dataset.live = String((+m.root.dataset.live || 0) + 1); // how many pages were drawn live (for checking)
      }
    } catch (e) {
      if (++lp.failed >= 3) { lp.on = false; console.warn('[mag] live pages off, the server pictures stay:', e); }
    } finally {
      lp.last.set(b, performance.now());
      lp.end = performance.now();
      lp.cost = lp.cost * 0.6 + Math.min(1500, lp.end - t0) * 0.4; // the first one also fetches the styles: capped
      lp.busy = false;
      if (alive()) setTimeout(pump, 16);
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
    leaf.ms = ms * Math.max(0.35, Math.abs(to - leaf.angle) / Math.PI);
    leaf.moving = true;
    need();
  };
  const go = (s) => {
    // past either end the closed booklet turns over: back from the front cover shows the back cover, and on
    s = s < 0 ? L : s > L ? 0 : s;
    if (s === spread) return;
    const dir = s > spread ? 1 : -1;
    for (const leaf of leaves) {
      const to = restAngle(leaf.k, s), g = restSag(s, leaf.k);
      if (leaf.to !== to || leaf.gTo !== g || (leaf.angle !== to && !leaf.moving)) animate(leaf, to, dir, FLIP_MS, g);
    }
    spread = s;
    where();
    need();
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
  const SPACE = 18; // px between neighbours on the wheel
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
  function where() {
    items.forEach((b, s) => {
      b.innerHTML = label(s); // numbers only, and the blank pages' invisible placeholder
      b.classList.toggle('on', s === spread);
      b.setAttribute('aria-selected', String(s === spread));
    });
    const half = wheel.clientWidth / 2;
    const size = (d) => Math.max(0.55, 1 - 0.12 * Math.abs(d)); // scale by distance from the open spread
    const width = items.map((b) => b.offsetWidth);
    const x = [];
    x[spread] = 0;
    for (let s = spread + 1; s <= L; s++) x[s] = x[s - 1] + (width[s - 1] * size(s - 1 - spread) + width[s] * size(s - spread)) / 2 + SPACE * size(s - spread);
    for (let s = spread - 1; s >= 0; s--) x[s] = x[s + 1] - (width[s + 1] * size(s + 1 - spread) + width[s] * size(s - spread)) / 2 - SPACE * size(s - spread);
    items.forEach((b, s) => {
      const k = size(s - spread);
      const seen = Math.abs(x[s]) < half;
      b.style.transform = `translateX(-50%) translateX(${x[s].toFixed(1)}px) scale(${k.toFixed(3)})`;
      b.style.opacity = seen ? Math.max(0, 1 - Math.abs(x[s]) / half).toFixed(3) : '0';
      b.style.visibility = seen ? 'visible' : 'hidden';
    });
  }
  // the first placement without the slide: the numbers start where they belong
  wheel.classList.add('still');
  where();
  requestAnimationFrame(() => requestAnimationFrame(() => wheel.classList.remove('still')));
  let wheelAt = 0;
  wheel.addEventListener('wheel', (e) => {
    e.preventDefault();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(d) < 4 || performance.now() - wheelAt < 140) return;
    wheelAt = performance.now();
    go(spread + Math.sign(d));
  }, { passive: false });

  // --- input: left-drag turns the top leaf, a click turns one, right-drag orbits, the wheel zooms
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
      } else animate(d.leaf, restAngle(d.leaf.k, spread), d.toLeft ? -1 : 1);
      return;
    }
    if (Math.abs(e.clientX - d.x) < 6 && Math.abs(e.clientY - d.y) < 6) go(spread + d.side); // a click: that side's page turns
  };
  // no zoom: the booklet stays at the editor's size (true size at 1:1); the wheel only keeps the page from scrolling
  const onWheel = (e) => e.preventDefault();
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
        const t = Math.min(1, (now - leaf.t0) / leaf.ms);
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
    if (Math.abs(view.tx - tx) > 0.05) { view.tx += (tx - view.tx) * 0.08; busy = true; } else view.tx = tx;
    placeCamera();
    renderer.render(scene, camera);
    placeCursors();
    if (busy || drag) need();
  }

  // --- the others' cursors, on the paper: each one on the page it's on, if that page is open, where it is on
  // it (mm from the page's top left), carried along as the paper bends and the view turns. Their arrows
  // (their own cursor theme, like in the editor) and name tags stay screen-size.
  const cursorLayer = m.root.querySelector('.mag-cursors');
  cursorLayer.replaceChildren(); // none left over from the last build
  const cursorEls = new Map(); // peer id -> element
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
  function placeCursors() {
    if (!m.live?.peers) return;
    const ids = m.live.ids();
    const seen = new Set();
    let arriving = 0; // those coming into view together come in one after another
    for (const p of m.live.peers()) {
      const c = p.cursor;
      const pageId = c && (c.page || p.page);
      const zi = pageId ? ids.indexOf(pageId) : -1;
      const b = zi < 0 ? 0 : order.indexOf(zi) + 1;
      const pt = b ? onPaper(b, c.x, c.y) : null;
      if (!pt) continue;
      seen.add(p.id);
      let el = cursorEls.get(p.id);
      const fresh = !el;
      if (fresh) {
        el = document.createElement('div');
        el.className = 'cursor';
        el.append(document.createElement('span'));
        cursorLayer.append(el);
        cursorEls.set(p.id, el);
      }
      el.firstChild.textContent = p.name || '';
      const r = p.look; // their cursor theme's arrow, if they have one
      el.classList.toggle('themed', !!r);
      if (r) Object.entries({ '--rc-img': `url(${r.url})`, '--rc-w': r.w, '--rc-h': r.h, '--rc-x': r.x, '--rc-y': r.y }).forEach(([k, v]) => el.style.setProperty(k, v));
      el.style.transform = `translate(${pt[0].toFixed(1)}px, ${pt[1].toFixed(1)}px)`;
      // a cursor coming into view fades in where it is (no glide from the corner)
      if (fresh) {
        el.style.setProperty('--i', arriving++);
        requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
      }
    }
    // and one going out of view (its page turned away, or they left) fades out
    for (const [id, el] of cursorEls) {
      if (seen.has(id)) continue;
      cursorEls.delete(id);
      el.classList.remove('in');
      el.style.setProperty('--i', 0);
      setTimeout(() => el.remove(), 180);
    }
  }
  m.peersChanged = () => placeCursors();
  resize();
  reset();
  // (no compileAsync: pictures arriving while it ran stayed white. The first frame compiles the shaders,
  // behind the loading screen, whose spinner keeps turning meanwhile)
  needed = false;
  need();
  m.ready = true;
  if (lp.on) lp.stale(); // after a quick rebuild: the pages not drawn yet (the open spread goes first)

  // the pictures come in: show the booklet once they're all there (or after a while anyway)
  // done: the number runs up to 100 % first, then the loading screen goes (see tick)
  const shown = () => { pct(100); prog.done = true; };
  const t0 = performance.now(), base = rendering ? 80 : 0, want = man.pages.length;
  // a rebuild (pages added or removed, maybe while the first build still loaded): no loading screen
  if (!opening) return m.root.querySelector('.mag-load')?.classList.add('gone');
  (function waitPics() {
    if (!alive()) return;
    const got = m.loaded || 0;
    pct(base + ((100 - base) * got) / Math.max(1, want), base + ((100 - base) * (got + 1)) / Math.max(1, want));
    if ((m.loaded || 0) >= want || performance.now() - t0 > 6000) return shown();
    setTimeout(waitPics, 100);
  })();
}
