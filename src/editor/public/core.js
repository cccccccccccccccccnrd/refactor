// Shared between the editor (app.js) and the print renderer (print.js):
// the plugin registry, the page renderer and the op logic.

// page sizes a zine can have, in millimetres; margin is the safe-area guide
export const FORMATS = {
  A6: { w: 105, h: 148, name: 'A6', margin: 6 },
  A7: { w: 74, h: 105, name: 'A7', margin: 5 }, // margin: also the printer's no-print border, see page.css
};
export const PAGE = { ...FORMATS.A7 }; // zines are A7 (setFormat() still follows a zine's format)
export const MARGIN = 6; // kept for plugins; PAGE.margin is the current one

/** Switch PAGE (and the CSS sizes of .page and friends) to a zine's format. */
export function setFormat(name) {
  Object.assign(PAGE, FORMATS[name] || FORMATS.A7);
  const s = document.documentElement.style;
  s.setProperty('--page-w', `${PAGE.w}mm`);
  s.setProperty('--page-h', `${PAGE.h}mm`);
  s.setProperty('--page-margin', `${PAGE.margin}mm`);
  document.documentElement.dataset.format = PAGE.name;
}

/** Rescale a zine's content from one format to another, keeping where things sit on the page.
 *  The server does exactly the same (server/store.js), so everyone ends up with the same numbers. */
export function rescale(zine, from, to) {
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
      if (typeof el.props?.size === 'number') el.props.size = Math.round(el.props.size * k * 10) / 10; // text in pt
    }
  }
}

// ---------------------------------------------------------------------------
// tiny DOM helper: h('div.foo', { onclick, style: {...} }, 'text', child)

export function h(sel, attrs, ...children) {
  const [tag, ...classes] = sel.split('.');
  const node = document.createElement(tag || 'div');
  if (classes.length) node.className = classes.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'style' && typeof v === 'object') {
      for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? node.style.setProperty(sk, sv) : (node.style[sk] = sv);
    }
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c instanceof Node ? c : String(c));
  return node;
}

// ---------------------------------------------------------------------------
// Registry — what plugins add to.

export function createRegistry() {
  return {
    types: new Map(), // type -> definition
    tools: [], // toolbar buttons
    fonts: [], // { name, css }
    dropHandlers: [], // (dataTransfer, at) => boolean|Promise<boolean>
    listeners: new Map(), // event -> Set<fn>
  };
}

export function emit(reg, event, ...args) {
  for (const fn of reg.listeners.get(event) || []) {
    try {
      fn(...args);
    } catch (e) {
      console.error(`listener for ${event} failed`, e);
    }
  }
}

// The part of the plugin API that works everywhere (editor and print).
export function baseApi(reg, mode) {
  return {
    PAGE,
    MARGIN,
    mode, // 'editor' | 'print'
    h,
    /**
     * Register an element type.
     * def: {
     *   label, icon,
     *   create(opts) -> { w, h, props }      defaults when inserted (opts.at = {x,y} in mm, optional)
     *   render(node, el, ctx)                draw into node (an absolutely sized box). Called on every change.
     *   fields: [{ key, label, type, ... }]  inspector fields (text, textarea, number, range, color, select, checkbox, font)
     *   inspector(container, el, ctx)        optional custom inspector UI
     *   edit(node, el, ctx) -> cleanup       optional: double-click editing (ctx.commit(propsPatch), ctx.done())
     *   keepAspect: bool                     resize keeps aspect ratio (shift toggles)
     *   toolbar: bool                        show an "add" button (default true)
     * }
     */
    registerElement(type, def) {
      reg.types.set(type, { label: type, toolbar: true, fields: [], ...def, type });
    },
    registerFont(name, css) {
      if (!reg.fonts.some((f) => f.name === name)) reg.fonts.push({ name, css });
    },
    fonts: () => reg.fonts.slice(),
    fontCss(name) {
      return reg.fonts.find((f) => f.name === name)?.css || name || 'sans-serif';
    },
    on(event, fn) {
      if (!reg.listeners.has(event)) reg.listeners.set(event, new Set());
      reg.listeners.get(event).add(fn);
      return () => reg.listeners.get(event).delete(fn);
    },
    // editor-only features are no-ops in print mode so plugins can call them unconditionally
    addTool() {},
    addDropHandler() {},
    toast() {},
  };
}

export async function loadPlugins(api) {
  const manifest = await fetch('/api/plugins').then((r) => r.json());
  const failed = [];
  for (const p of manifest.plugins) {
    if (p.css) document.head.append(h('link', { rel: 'stylesheet', href: p.css }));
  }
  for (const p of manifest.plugins) {
    if (!p.client) continue;
    try {
      const mod = await import(p.client);
      await mod.default?.(api);
    } catch (e) {
      console.error(`plugin ${p.name} failed`, e);
      failed.push(p.name);
    }
  }
  return { manifest, failed };
}

// ---------------------------------------------------------------------------
// Rendering a page. Works incrementally: call it again after every change.

export function renderPage(pageNode, page, reg, ctx = {}) {
  const cache = (pageNode._cache ||= new Map());
  const seen = new Set();
  for (const el of page.elements) {
    seen.add(el.id);
    let rec = cache.get(el.id);
    if (!rec) {
      const inner = h('div.el-inner');
      const node = h('div.el', inner);
      node.dataset.id = el.id;
      pageNode.append(node);
      rec = { node, inner, sig: null, type: null };
      cache.set(el.id, rec);
    }
    const { node, inner } = rec;
    node.dataset.type = el.type;
    node.style.left = `${el.x}mm`;
    node.style.top = `${el.y}mm`;
    node.style.width = `${el.w}mm`;
    node.style.height = `${el.h}mm`;
    node.style.transform = el.rot ? `rotate(${el.rot}deg)` : '';
    node.style.zIndex = String(Math.round(el.z || 0));

    if (ctx.editingId === el.id) continue; // don't fight the person typing
    const sig = `${el.type}|${el.w}|${el.h}|${JSON.stringify(el.props)}`;
    if (sig === rec.sig) continue;
    if (rec.type !== el.type) {
      inner.replaceChildren();
      inner.removeAttribute('style');
      inner.className = 'el-inner';
      rec.type = el.type;
    }
    const def = reg.types.get(el.type);
    try {
      if (def) def.render(inner, el, ctx);
      else {
        inner.className = 'el-inner el-missing';
        inner.textContent = `missing plugin: ${el.type}`;
      }
    } catch (e) {
      console.error(`render ${el.type} failed`, e);
      inner.className = 'el-inner el-missing';
      inner.textContent = `${el.type}: ${e.message}`;
    }
    rec.sig = sig;
  }
  for (const [id, rec] of cache) {
    if (!seen.has(id)) {
      rec.node.remove();
      cache.delete(id);
    }
  }
}

export function invalidate(pageNode, id) {
  const rec = pageNode?._cache?.get(id);
  if (rec) rec.sig = null;
}

// ---------------------------------------------------------------------------
// Client-side op application (the server validates; we trust what it sends).

export function findPage(zine, id) {
  return zine.pages.find((p) => p.id === id);
}

export function findElement(zine, id) {
  for (const p of zine.pages) {
    const el = p.elements.find((e) => e.id === id);
    if (el) return { page: p, el };
  }
  return null;
}

// skipKeys: Set of patch keys ('x', 'props.text', …) not to apply (local edits in flight)
export function applyOp(zine, op, skipKeys) {
  switch (op.t) {
    case 'zine.title':
      zine.title = op.title;
      break;
    case 'zine.format':
      if ((zine.format || 'A6') !== op.format) {
        rescale(zine, zine.format || 'A6', op.format);
        zine.format = op.format;
      }
      break;
    case 'page.add': {
      if (zine.pages.some((p) => p.id === op.id)) break;
      let i = zine.pages.length;
      if (op.after) {
        const j = zine.pages.findIndex((p) => p.id === op.after);
        if (j >= 0) i = j + 1;
      }
      zine.pages.splice(i, 0, { id: op.id, elements: structuredClone(op.elements || []) });
      break;
    }
    case 'page.remove': {
      const i = zine.pages.findIndex((p) => p.id === op.id);
      if (i >= 0) zine.pages.splice(i, 1);
      break;
    }
    case 'page.move': {
      const i = zine.pages.findIndex((p) => p.id === op.id);
      if (i < 0) break;
      const [p] = zine.pages.splice(i, 1);
      zine.pages.splice(Math.min(op.index, zine.pages.length), 0, p);
      break;
    }
    case 'el.add': {
      const p = findPage(zine, op.page);
      if (p && !p.elements.some((e) => e.id === op.el.id)) p.elements.push(structuredClone(op.el));
      break;
    }
    case 'el.update': {
      const el = findPage(zine, op.page)?.elements.find((e) => e.id === op.id);
      if (!el) break;
      for (const [k, v] of Object.entries(op.patch)) {
        if (k === 'props') {
          for (const [pk, pv] of Object.entries(v)) {
            if (skipKeys?.has(`props.${pk}`)) continue;
            if (pv === null) delete el.props[pk];
            else el.props[pk] = structuredClone(pv);
          }
        } else if (!skipKeys?.has(k)) el[k] = v;
      }
      break;
    }
    case 'el.remove': {
      const p = findPage(zine, op.page);
      if (!p) break;
      const i = p.elements.findIndex((e) => e.id === op.id);
      if (i >= 0) p.elements.splice(i, 1);
      break;
    }
    case 'el.transfer': {
      const from = findPage(zine, op.page);
      const to = findPage(zine, op.to);
      const i = from?.elements.findIndex((e) => e.id === op.id) ?? -1;
      if (i < 0 || !to) break;
      const [el] = from.elements.splice(i, 1);
      to.elements.push(el);
      break;
    }
  }
}

export function patchKeys(patch) {
  const keys = [];
  for (const [k, v] of Object.entries(patch || {})) {
    if (k === 'props') for (const pk of Object.keys(v)) keys.push(`props.${pk}`);
    else keys.push(k);
  }
  return keys;
}

export const uid = () => Math.random().toString(36).slice(2, 10);

// ---------------------------------------------------------------------------
// The cover (the first spread: pages 1 and 2) is locked: one person alone cannot add, change, move or remove
// anything on it. A drag onto (or on, or off) the cover only stays when someone else is dragging on the cover
// at the same moment. Shared by the editor and the server.
export const coverIds = (zine) => zine.pages.slice(0, 2).map((p) => p.id);
export function touchesCover(zine, op) {
  const c = coverIds(zine);
  switch (op.t) {
    case 'el.add': case 'el.update': case 'el.remove': return c.includes(op.page);
    case 'el.transfer': return c.includes(op.page) || c.includes(op.to);
    case 'page.remove': return c.includes(op.id);
    case 'page.move': return c.includes(op.id) || op.index < 2;
    default: return false;
  }
}

// The back of the cover (page 2) always carries, at its foot: the date and time of the print, the print's number
// and the software build. In the editor it shows the time now and the number the next print gets.
export function placeColophon(pageNode, info) {
  let c = pageNode.querySelector(':scope > .colophon');
  if (!info) return c?.remove();
  if (!c) pageNode.append((c = h('div.colophon')));
  // build arrives as "refactor 0.1.0 build abc1234"
  const [, version = '', hash = ''] = /^refactor (\S+) build (\S+)/.exec(info.build || '') || [];
  const d = new Date(info.t * 1000), p2 = (n) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  // two lines in each bottom corner: version over print number on the left, build over date on the right
  const left = `refactor V${version || '0.0.0'}\nprint no. ${String(info.no ?? 0).padStart(5, '0')}`;
  const right = `build ${hash || '0000000'}\n${date}`;
  if (c.dataset.text === left + right) return;
  c.dataset.text = left + right;
  c.replaceChildren(h('span', left), h('span', right));
}

// Page numbers. The cover (the first spread: front cover and back cover) has none, it counts as 000; the
// inside is numbered from 001 (the zine's third page). Everywhere a page number shows, it comes from here.
export const pageNumber = (index) => (index < 2 ? null : index - 1);
export const pageNumberText = (index) => (index < 2 ? (index === 0 ? 'front cover' : 'back cover') : String(index - 1).padStart(3, '0'));

// like a master page: every inside page's number at the foot, centred, three digits (001); none on the cover
export function placeFolio(pageNode, index, count) {
  let f = pageNode.querySelector(':scope > .folio');
  const show = index >= 2 && index < count;
  if (!show) return f?.remove();
  if (!f) pageNode.append((f = h('div.folio')));
  const text = pageNumberText(index);
  if (f.textContent !== text) f.textContent = text;
}

// The back of the cover (page 2) lists, from the top, one a line, everyone who has placed at least one thing that is in the zine now, in the
// order they first placed something. Like the colophon it is part of the page, not an element.
export function contributors(zine) {
  const first = new Map();
  for (const p of zine.pages) for (const e of p.elements) {
    const name = typeof e.by === 'string' && e.by.trim();
    if (name && !(first.get(name) <= (e.at || 0))) first.set(name, e.at || 0);
  }
  return [...first].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([n]) => n);
}
export function placeContributors(pageNode, names) {
  let c = pageNode.querySelector(':scope > .contributors');
  if (!names?.length) return c?.remove();
  if (!c) pageNode.append((c = h('div.contributors')));
  const text = names.join('\n');
  if (c.dataset.text === text) return;
  c.dataset.text = text;
  c.replaceChildren(...names.map((n) => h('div', n)));
}
