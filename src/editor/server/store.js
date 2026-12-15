// Zine state, operations and persistence.
// A zine is plain JSON: { id, title, created, pages: [{ id, elements: [el] }] }
// An element: { id, type, x, y, w, h, rot, z, props: {} } — units are millimetres.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const PAGE = { w: 74, h: 105, name: 'A7' }; // every zine is A7; older A6 ones are scaled on load
// the sizes a zine can have (public/core.js has the same list)
export const FORMATS = { A6: { w: 105, h: 148 }, A7: { w: 74, h: 105 } };

// same as rescale() in public/core.js: keep where things sit, scale sizes and text
function rescale(zine, from, to) {
  const a = FORMATS[from] || FORMATS.A6, b = FORMATS[to] || FORMATS.A6;
  const kx = b.w / a.w, ky = b.h / a.h, k = Math.sqrt(kx * ky);
  const r = (v) => Math.round(v * 100) / 100;
  for (const p of zine.pages) {
    for (const el of p.elements) {
      const cx = (el.x + el.w / 2) * kx, cy = (el.y + el.h / 2) * ky;
      el.w = r(el.w * k);
      el.h = r(el.h * k);
      el.x = r(cx - el.w / 2);
      el.y = r(cy - el.h / 2);
      if (typeof el.props?.size === 'number') el.props.size = Math.round(el.props.size * k * 10) / 10;
    }
  }
}

export const MAX_PAGES = 100; // 25 folded sheets: as many as the stapler goes through
const MAX_ELEMENTS = 300;
const MAX_PROPS_BYTES = 64 * 1024;

export const newId = (n = 8) => crypto.randomBytes(n).toString('base64url').slice(0, n);
const isId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(s);
const num = (v, min, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);

function cleanProps(props) {
  if (props === undefined) return undefined;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return undefined;
  const json = JSON.stringify(props);
  if (json.length > MAX_PROPS_BYTES) throw new Error('props too large');
  return JSON.parse(json);
}

// Bot artwork used to be copied into every save, snapshot and preview.
function storePng(dir, props) {
  const prefix = 'data:image/png;base64,';
  if (!dir || typeof props?.src !== 'string' || !props.src.startsWith(prefix)) return false;
  const encoded = props.src.slice(prefix.length);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return false;
  const name = crypto.createHash('sha256').update(bytes).digest('hex') + '.png';
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, bytes, { flush: true });
    fs.renameSync(tmp, file);
  }
  if (!fs.readFileSync(file).equals(bytes)) throw new Error('Stored PNG does not match its hash');
  props.src = '/uploads/' + name;
  return true;
}

// Geometry fields allowed on elements, with clamps.
const GEOM = {
  x: [-PAGE.w, PAGE.w * 2],
  y: [-PAGE.h, PAGE.h * 2],
  w: [1, PAGE.w * 3],
  h: [1, PAGE.h * 3],
  rot: [-360, 360],
  z: [-1e6, 1e6],
};

function cleanElement(el, uploads) {
  if (!el || !isId(el.id) || typeof el.type !== 'string' || !/^[a-z0-9_-]{1,32}$/i.test(el.type)) {
    throw new Error('invalid element');
  }
  const out = { id: el.id, type: el.type, x: 10, y: 10, w: 40, h: 20, rot: 0, z: 0, props: {} };
  for (const [k, [min, max]] of Object.entries(GEOM)) {
    const v = num(el[k], min, max);
    if (v !== undefined) out[k] = v;
  }
  out.props = cleanProps(el.props) || {};
  if (out.type === 'image') storePng(uploads, out.props);
  if (typeof el.by === 'string') out.by = el.by.slice(0, 40);
  return out;
}

function cleanPatch(patch) {
  if (!patch || typeof patch !== 'object') throw new Error('invalid patch');
  const out = {};
  for (const [k, [min, max]] of Object.entries(GEOM)) {
    if (k in patch) {
      const v = num(patch[k], min, max);
      if (v !== undefined) out[k] = v;
    }
  }
  if ('props' in patch) out.props = cleanProps(patch.props) || {};
  return out;
}

export function emptyZine(title = 'Untitled zine') {
  return {
    id: newId(),
    title,
    format: 'A7',
    created: Date.now(),
    // pages always come in spreads of two; the first spread is the cover
    pages: [{ id: newId(), elements: [] }, { id: newId(), elements: [] }],
  };
}

// Apply an op to a zine in place. Returns the (possibly normalised) op to broadcast.
// Throws on invalid ops. Ops are designed so that applying them in server order
// on every client converges (last writer wins per field / per prop key).
export function applyOp(zine, op, meta = {}) {
  const page = (id) => {
    const p = zine.pages.find((p) => p.id === id);
    if (!p) throw new Error('no such page');
    return p;
  };

  switch (op.t) {
    case 'zine.title': {
      if (typeof op.title !== 'string') throw new Error('bad title');
      zine.title = op.title.slice(0, 120);
      return { t: op.t, title: zine.title };
    }
    case 'zine.format': {
      if (!(op.format in FORMATS)) throw new Error('bad format');
      if ((zine.format || 'A6') !== op.format) {
        rescale(zine, zine.format || 'A6', op.format);
        zine.format = op.format;
      }
      return { t: op.t, format: op.format };
    }
    case 'page.add': {
      if (zine.pages.length >= MAX_PAGES) throw new Error('too many pages');
      const id = isId(op.id) ? op.id : newId();
      if (zine.pages.some((p) => p.id === id)) throw new Error('duplicate page');
      let index = zine.pages.length;
      if (op.after) {
        const i = zine.pages.findIndex((p) => p.id === op.after);
        if (i >= 0) index = i + 1;
      }
      const elements = Array.isArray(op.elements) ? op.elements.slice(0, MAX_ELEMENTS).map(el => cleanElement(el, meta.uploads)) : [];
      zine.pages.splice(index, 0, { id, elements });
      return { t: op.t, id, after: op.after ?? null, elements };
    }
    case 'page.remove': {
      if (zine.pages.length <= 1) throw new Error('cannot remove last page');
      const i = zine.pages.findIndex((p) => p.id === op.id);
      if (i < 0) throw new Error('no such page');
      zine.pages.splice(i, 1);
      return { t: op.t, id: op.id };
    }
    case 'page.move': {
      const i = zine.pages.findIndex((p) => p.id === op.id);
      if (i < 0) throw new Error('no such page');
      const to = num(op.index, 0, zine.pages.length - 1);
      if (to === undefined) throw new Error('bad index');
      const [p] = zine.pages.splice(i, 1);
      zine.pages.splice(Math.round(to), 0, p);
      return { t: op.t, id: op.id, index: Math.round(to) };
    }
    case 'el.add': {
      const p = page(op.page);
      if (p.elements.length >= MAX_ELEMENTS) throw new Error('too many elements');
      const el = cleanElement(op.el, meta.uploads);
      el.at = Date.now(); // when it was placed (shown in the object panel)
      if (p.elements.some((e) => e.id === el.id)) throw new Error('duplicate element');
      p.elements.push(el);
      return { t: op.t, page: p.id, el };
    }
    case 'el.update': {
      const p = page(op.page);
      const el = p.elements.find((e) => e.id === op.id);
      if (!el) throw new Error('no such element');
      const patch = cleanPatch(op.patch);
      if (el.type === 'image') storePng(meta.uploads, patch.props);
      const { props, ...geom } = patch;
      Object.assign(el, geom);
      // props are merged key by key so two people editing different props don't clobber each other
      if (props) {
        for (const [k, v] of Object.entries(props)) {
          if (v === null) delete el.props[k];
          else el.props[k] = v;
        }
        if (JSON.stringify(el.props).length > MAX_PROPS_BYTES) throw new Error('props too large');
      }
      // last change: when and by whom (shown in the object panel)
      const stamp = { mt: Date.now(), ...(meta.name ? { mby: String(meta.name).slice(0, 40) } : {}) };
      Object.assign(el, stamp);
      return { t: op.t, page: p.id, id: el.id, patch: { ...patch, ...stamp } };
    }
    case 'el.remove': {
      const p = page(op.page);
      const i = p.elements.findIndex((e) => e.id === op.id);
      if (i < 0) throw new Error('no such element');
      p.elements.splice(i, 1);
      return { t: op.t, page: p.id, id: op.id };
    }
    case 'el.transfer': {
      // move an element to another page
      const from = page(op.page);
      const to = page(op.to);
      const i = from.elements.findIndex((e) => e.id === op.id);
      if (i < 0) throw new Error('no such element');
      if (to.elements.length >= MAX_ELEMENTS) throw new Error('too many elements');
      const [el] = from.elements.splice(i, 1);
      to.elements.push(el);
      return { t: op.t, page: from.id, to: to.id, id: el.id };
    }
    default:
      throw new Error(`unknown op ${op.t}`);
  }
}

// ---------------------------------------------------------------------------
// Persistence: one JSON file per zine in data/zines/, written atomically and debounced.

export class Store {
  constructor(dir) {
    this.uploads = path.join(dir, 'uploads');
    fs.mkdirSync(this.uploads, { recursive: true });
    this.dir = path.join(dir, 'zines');
    fs.mkdirSync(this.dir, { recursive: true });
    this.zines = new Map();
    this.timers = new Map();
    const migrated = [];
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const z = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'));
        if (z && isId(z.id) && Array.isArray(z.pages)) {
          // pages come in spreads: pad older documents to an even page count
          if (z.pages.length % 2) z.pages.push({ id: newId(), elements: [] });
          z.title = 'refactor'; // there is one zine and it is called refactor
          delete z.templates; // templates were removed
          if (z.format !== 'A7') {
            // zines are A7 now: scale an A6 one down, keeping where things sit (the A6 file is kept as .a6.bak)
            fs.copyFileSync(path.join(this.dir, f), path.join(this.dir, `${f}.a6.bak`));
            rescale(z, z.format || 'A6', 'A7');
            z.format = 'A7';
            migrated.push(z.id);
          }
          this.zines.set(z.id, z);
        }
      } catch (e) {
        console.warn(`[store] could not read ${f}: ${e.message}`);
      }
    }
    for (const z of this.zines.values()) {
      if (this.externalize(z) || migrated.includes(z.id)) this.saveNow(z.id);
    }
    if (this.zines.size === 0) {
      const z = emptyZine('refactor');
      this.zines.set(z.id, z);
      this.saveNow(z.id);
    }
  }

  externalize(zine) {
    let changed = false;
    for (const page of zine.pages) {
      for (const el of page.elements) {
        if (el.type === 'image' && storePng(this.uploads, el.props)) changed = true;
      }
    }
    return changed;
  }

  list() {
    return [...this.zines.values()]
      .map((z) => ({ id: z.id, title: z.title, created: z.created, pages: z.pages.length, archived: !!z.archived }))
      .sort((a, b) => b.created - a.created);
  }

  get(id) {
    return this.zines.get(id);
  }

  create(title) {
    const z = emptyZine(title);
    this.zines.set(z.id, z);
    this.saveNow(z.id);
    return z;
  }

  apply(id, op, meta = {}) {
    const z = this.zines.get(id);
    if (!z) throw new Error('no such zine');
    const out = applyOp(z, op, { ...meta, uploads: this.uploads });
    this.save(id);
    return out;
  }

  restore(id, snapshot) {
    const current = this.get(id);
    if (!current || snapshot?.id !== id || !snapshot.pages?.length || snapshot.pages.length % 2) {
      throw new Error('Invalid snapshot');
    }
    this.externalize(snapshot);
    const restored = { ...snapshot, epoch: newId(16) };
    this.zines.set(id, restored);
    try {
      this.saveNow(id);
    } catch (error) {
      this.zines.set(id, current);
      this.save(id);
      throw error;
    }
    return restored;
  }

  save(id) {
    if (this.timers.has(id)) return;
    this.timers.set(id, setTimeout(() => this.saveNow(id), 2000));
  }

  saveNow(id) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const z = this.zines.get(id);
    if (!z) return;
    const file = path.join(this.dir, `${id}.json`);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(z, null, 1));
    fs.renameSync(tmp, file);
  }

  flush() {
    for (const id of [...this.timers.keys()]) this.saveNow(id);
  }
}
