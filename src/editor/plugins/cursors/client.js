import { h } from '/core.js';

// Cursor themes from the rw-designer.com library, converted by server.js.
// Your own theme replaces the --cur-* variables the stylesheet uses; other people's themes are fetched
// the same way to draw their arrows on the pages.

const themes = new Map(); // slug -> manifest | null (once loaded)
const loading = new Map(); // slug -> promise

/** The theme's manifest, or null; undefined while it's still loading (calls onLoad when it arrives). */
export function themeNow(slug, onLoad) {
  if (!slug) return null;
  if (themes.has(slug)) return themes.get(slug);
  loadTheme(slug).then(() => onLoad?.());
  return undefined;
}

export function loadTheme(slug) {
  if (!slug) return Promise.resolve(null);
  if (themes.has(slug)) return Promise.resolve(themes.get(slug));
  if (!loading.has(slug)) {
    loading.set(slug, fetch(`/api/cursors/set/${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((t) => {
        themes.set(slug, t);
        loading.delete(slug);
        return t;
      }));
  }
  return loading.get(slug);
}

// what each of our cursors falls back to while a theme lacks it
const FALLBACK = { grab: 'pointer', grabbing: 'pointer', copy: 'default', wait: 'progress', progress: 'default' };
const KEYWORD = { default: 'default', pointer: 'pointer', text: 'text', move: 'move', 'ew-resize': 'ew-resize', 'ns-resize': 'ns-resize', 'nwse-resize': 'nwse-resize', 'nesw-resize': 'nesw-resize', 'not-allowed': 'not-allowed', crosshair: 'crosshair', grab: 'grab', grabbing: 'grabbing', copy: 'copy', wait: 'wait', progress: 'progress' };

let currentTheme;

/** Use a theme for this page's own cursors (null: the built-in WinClassic Silver). */
export async function applyCursorTheme(slug) {
  let style = document.getElementById('cursor-theme');
  if (!style) document.head.append((style = Object.assign(document.createElement('style'), { id: 'cursor-theme' })));
  currentTheme = slug;
  const t = await loadTheme(slug);
  if (currentTheme !== slug) return;
  if (!t) return (style.textContent = '');
  const decl = [];
  for (const name of Object.keys(KEYWORD)) {
    const r = t.roles[name] || t.roles[FALLBACK[name]] || t.roles[FALLBACK[FALLBACK[name]]];
    if (r) decl.push(`--cur-${name}: url(${r.url}) ${r.x} ${r.y}, ${KEYWORD[name]};`);
  }
  style.textContent = `:root { ${decl.join(' ')} }`;
}


// cursor pictures come with all kinds of empty space around the arrow: crop each to its visible pixels once,
// so every arrow in the list shows at the same size
const arrows = new Map(); // url -> cropped data URL ('' while working on it)
function arrow(url, refresh) {
  const done = arrows.get(url);
  if (done) return done;
  if (done === undefined) {
    arrows.set(url, '');
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const { data } = g.getImageData(0, 0, c.width, c.height);
      let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        if (data[(y * c.width + x) * 4 + 3] > 24) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      }
      if (x1 < 0) return arrows.set(url, url);
      const o = document.createElement('canvas');
      o.width = x1 - x0 + 1;
      o.height = y1 - y0 + 1;
      o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
      arrows.set(url, o.toDataURL());
      refresh();
    };
    img.onerror = () => arrows.set(url, url);
    img.src = url;
  }
  return url;
}

// cursors: any set from the rw-designer.com cursor library; everyone sees your arrow

const credit = (t) => (t ? [t.author && `by ${t.author}`, t.license].filter(Boolean).join(' · ') : 'by nibbler · CC BY-NC');

// every set we can offer: the built-in one, the ones already on this box, then the library, page by page
const lib = { installed: null, items: [], page: 0, pages: Infinity, loading: null, scroll: 0 };

async function moreCursors() {
  if (lib.loading || lib.page >= lib.pages) return lib.loading;
  lib.loading = (async () => {
    if (!lib.installed) lib.installed = await fetch('/api/cursors/installed').then((r) => r.json()).catch(() => []);
    const d = await fetch(`/api/cursors/library?page=${lib.page}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!d) { lib.pages = lib.page; return; }
    const have = new Set([...lib.installed.map((t) => t.slug), ...lib.items.map((t) => t.slug)]);
    lib.items.push(...d.items.filter((t) => !have.has(t.slug)));
    lib.pages = d.pages;
    lib.page++;
  })().finally(() => (lib.loading = null));
  return lib.loading;
}

let picker = null; // the open cursor picker: { el, close }

function cursorBlock(slug, saveSetting) {
  const useTheme = (slug) => saveSetting('cursorTheme', slug || null);
  const img = h('img.p-cur-teaser', { alt: '' });
  const btn = h('button.ghost.tiny.p-cur-btn', { type: 'button', 'aria-haspopup': 'listbox' }, 'Customize your cursor', h('kbd.p-kbd', 'c'));
  const text = h('div.p-cur-text');
  const grid = h('div.p-cur-grid', { role: 'listbox', 'aria-label': 'Cursors' });
  const search = h('input.p-cur-search', { type: 'search', placeholder: 'Search', 'aria-label': 'Search cursors', spellcheck: false });
  // the whole library, to browse on its own site
  const browse = h('button.p-cur-browse', { type: 'button', title: 'Browse all cursors on rw-designer.com', 'aria-label': 'Browse all cursors on rw-designer.com' });
  // drawn rather than a ↗ from the font, so it sits dead centre
  browse.innerHTML = '<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><path d="M4 10 10 4M5 4h5v5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  browse.onclick = () => window.open('https://www.rw-designer.com/cursor-library', '_blank', 'noopener');
  const pop = h('div.p-cur-pop', grid, h('div.p-cur-bar', search, browse));
  const pick = h('div.p-cur-pick', img, pop);
  const show = (t) => {
    img.src = t ? `/api/cursors/teaser/${t.slug}.png` : '/plugins/cursors/files/default@2x.png';
    img.onerror = () => (img.src = t?.roles.default.url || '/plugins/cursors/files/default.png');
    text.replaceChildren(h('div', { title: credit(t) }, t ? t.title : 'WinClassic Silver'), btn); // credit: author and license, as the sets ask
  };
  show(null);
  if (slug) loadTheme(slug).then((t) => show(t));

  const tile = (s, name, src) => {
    const b = h('button.p-cur-tile', { className: `p-cur-tile${(s || '') === (slug || '') ? ' on' : ''}`, title: name, role: 'option' });
    const i = h('img', { src, alt: name, loading: 'lazy' });
    b.classList.add('loading'); // shimmers until its picture is in
    i.onload = () => b.classList.remove('loading');
    i.onerror = () => b.remove();
    b.append(i);
    b.onclick = async () => {
      if (!s) return useTheme(null);
      b.classList.add('busy');
      const t = await loadTheme(s);
      b.classList.remove('busy');
      if (!t) return b.classList.add('bad');
      useTheme(s);
    };
    return b;
  };
  let shown = 0;
  let query = '';
  const fill = () => {
    if (query) return;
    // the one in use first, then the built-in one, the ones on this box, and the library
    if (!grid.childElementCount) {
      const mine = slug && (lib.installed || []).find((t) => t.slug === slug);
      grid.append(
        slug ? tile(slug, mine?.title || slug, `/api/cursors/teaser/${slug}.png`) : tile(null, 'WinClassic Silver', '/plugins/cursors/files/default@2x.png'),
        ...(slug ? [tile(null, 'WinClassic Silver', '/plugins/cursors/files/default@2x.png')] : []),
        ...(lib.installed || []).filter((t) => t.slug !== slug).map((t) => tile(t.slug, t.title, `/api/cursors/teaser/${t.slug}.png`)),
      );
    }
    grid.append(...lib.items.slice(shown).filter((t) => t.slug !== slug).map((t) => tile(t.slug, t.name, `/api/cursors/teaser/${t.slug}.png`)));
    shown = lib.items.length;
  };
  // near the end: the next page of the library, with shimmering stand-in tiles while it loads
  const grow = async () => {
    if (query || grid.scrollTop + grid.clientHeight < grid.scrollHeight - 120) return;
    if (lib.page >= lib.pages) return;
    if (!grid.querySelector('.p-cur-skel')) grid.append(...Array.from({ length: 6 }, () => h('div.p-cur-skel')));
    await moreCursors();
    grid.querySelectorAll('.p-cur-skel').forEach((s) => s.remove());
    fill();
  };
  let searchTimer = 0;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const q = search.value.trim();
      if (q === query) return;
      query = q;
      grid.replaceChildren();
      shown = 0;
      grid.scrollTop = 0;
      if (!q) return fill();
      const d = await fetch(`/api/cursors/library?search=${encodeURIComponent(q)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (query !== q) return; // typed on meanwhile
      grid.replaceChildren(...(d?.items || []).map((t) => tile(t.slug, t.name, `/api/cursors/teaser/${t.slug}.png`)));
    }, 350);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  const close = () => {
    pick.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    if (picker?.el === pick) picker = null;
    document.activeElement?.blur?.();
  };
  const open = async () => {
    picker?.close();
    picker = { el: pick, close };
    btn.setAttribute('aria-expanded', 'true');
    // fill it before it shows, so it doesn't grow while it animates in
    if (!lib.installed || lib.loading) await (lib.loading || moreCursors());
    if (picker?.el !== pick) return; // closed meanwhile
    fill();
    pick.classList.add('open');
    if (!query) grid.scrollTop = lib.scroll;
    grow();
  };
  grid.addEventListener('scroll', () => { if (!query) lib.scroll = grid.scrollTop; grow(); }, { passive: true });
  // the whole row is the switch (clicks inside the open picker stay there)
  const row = h('div.p-cur', pick, text);
  row.onclick = (e) => { if (!pop.contains(e.target)) pick.classList.contains('open') ? close() : open(); };
  return h('div.p-set.p-set-cur', row);
}


function paint(el, p, refresh) {
  el.firstChild.textContent = p.name || '';
  const r = themeNow(p.cur, refresh)?.roles?.default;
  el.classList.toggle('themed', !!r);
  if (r) Object.entries({ '--rc-img': `url(${r.url})`, '--rc-w': r.w, '--rc-h': r.h, '--rc-x': r.x, '--rc-y': r.y })
    .forEach(([k, v]) => el.style.setProperty(k, v));
}

export default function (zine) {
  if (zine.mode !== 'editor') return;
  zine.registerSetting({ key: 'cursors', label: "Other users' cursors and name tags", type: 'toggle', def: true, kbd: 'y' });
  zine.on('settings', (settings) => {
    document.body.classList.toggle('no-cursors', !settings.cursors);
    document.body.classList.toggle('no-tags', !settings.cursors);
    applyCursorTheme(settings.cursorTheme || null);
  });
  zine.on('presence', (p) => { p.cur = zine.settings.cursorTheme || null; });
  zine.on('settingsRows', (rows, s) => {
    picker = null;
    rows.push(cursorBlock(s.cursorTheme, zine.saveSetting));
  });
  zine.on('person', (slot, p, refresh) => {
    const url = themeNow(p.cur, refresh)?.roles?.default?.url || '/plugins/cursors/files/default.png';
    slot.append(h('img.p-arrow', { src: arrow(url, refresh), alt: '' }));
  });
  zine.on('inspector', (box, el) => {
    if (!el) box.querySelector('.help')?.append(h('p', h('kbd', 'y'), ' other users’ cursors · ', h('kbd', 'c'), ' cursor picker'));
  });

  let pickerTimer;
  zine.on('shortcut', (e) => {
    if (e.key.toLowerCase() === 'y') {
      e.preventDefault();
      zine.saveSetting('cursors', !zine.settings.cursors);
      zine.toast(zine.settings.cursors ? "other users' cursors on" : "other users' cursors off", 1200);
    } else if (e.key === 'Escape' && picker) {
      e.preventDefault();
      picker.close();
    } else if (e.key.toLowerCase() === 'c') {
      e.preventDefault();
      clearTimeout(pickerTimer);
      if (picker) return picker.close();
      const wait = zine.panelOpen() ? 0 : 340;
      if (!lib.installed) moreCursors();
      zine.openPanel();
      pickerTimer = setTimeout(() => document.querySelector('#you .p-cur-btn')?.click(), wait);
    }
  });
  zine.on('panelClose', () => { clearTimeout(pickerTimer); picker?.close(); });
  // an open cursor picker closes on a click anywhere else
  addEventListener('pointerdown', (e) => {
    if (picker && !picker.el.contains(e.target) && !e.target.closest('.p-cur')) picker.close();
  }, true);

  zine.on('overlay', (layer, page, peers) => {
    for (const [id, p] of peers) {
      if (!p.cursor || (p.cursor.page || p.page) !== page.id) continue;
      const el = h('div.cursor', { style: { left: `${p.cursor.x}mm`, top: `${p.cursor.y}mm` }, 'data-peer': id }, h('span.peer-label'));
      paint(el, p, zine.refreshOverlay);
      layer.append(el);
    }
  });

  // Keep the magazine's arrows between frames so moves and arrivals animate.
  const arrowsByLayer = new WeakMap();
  zine.on('magOverlay', (layer, project, peers) => {
    if (!arrowsByLayer.has(layer)) arrowsByLayer.set(layer, new Map());
    const cursorEls = arrowsByLayer.get(layer);
    const seen = new Set();
    let arriving = 0; // those coming into view together come in one after another
    for (const [id, p] of peers) {
      if (!p.cursor || p.away) continue;
      const pt = project(p.cursor.page || p.page, p.cursor.x, p.cursor.y);
      if (!pt) continue;
      seen.add(id);
      let el = cursorEls.get(id);
      const fresh = !el || el.parentNode !== layer;
      if (fresh) {
        el = h('div.cursor', h('span.peer-label'));
        layer.append(el);
        cursorEls.set(id, el);
      }
      paint(el, p, zine.refreshOverlay);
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
  });
}
