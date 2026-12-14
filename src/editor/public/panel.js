// The panel, floating over the editor (the panel button in the toolbar, or /#panel). It reads the editor's
// own state: what a print takes (with the cut-and-fold steps), who is here and what they're doing, what
// happened lately, and your own settings.

import { h, pageNumberText } from './core.js';
import { bookletInfo } from './booklet-info.js';
import { SETTINGS, loadSettings, saveSetting, saveName, onSettingsChange } from './settings.js';
import { loadTheme, themeNow } from './cursor-theme.js';

let ctx = null; // from the editor: { zine(), peers(), self(), goToPage(id), onToggle(open) }
let root = null;
let isOpen = false;
const $ = (s) => root.querySelector(s);
const P = {
  get zine() { return ctx.zine(); },
  get peers() { return ctx.peers(); },
  seen: new Map(), server: null,
};
const myName = () => localStorage.getItem('name') || 'someone';

// --- helpers
// where someone is, as a label: 'cover', or the inside page's number (see pageNumberText in core.js)
const pageNo = (id) => {
  const i = P.zine?.pages.findIndex((p) => p.id === id) ?? -1;
  return i < 0 ? null : i < 2 ? 'cover' : pageNumberText(i);
};
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const findEl = (id) => {
  for (const p of P.zine?.pages || []) {
    const el = p.elements.find((e) => e.id === id);
    if (el) return { page: p, el };
  }
  return null;
};
const TYPE = { text: 'text', image: 'picture', shape: 'shape' };
const typeName = (t) => TYPE[t] || t || 'thing';
const openPage = (id) => {
  closePanel();
  if (id) ctx.goToPage(id);
};

// replace a list's children only when what it shows changed
const shown = new Map();
function swap(sel, nodes) {
  const key = nodes.map((n) => n.outerHTML).join('');
  if (shown.get(sel) === key) return;
  shown.set(sel, key);
  $(sel).replaceChildren(...nodes);
}

// Updates the nodes already on screen to look like the new ones, changing only what differs, so a row under
// the pointer stays the same node (its hover holds, nothing flickers). For lists without listeners of their own.
function morphChildren(parent, nodes) {
  const old = [...parent.childNodes];
  nodes.forEach((n, i) => {
    const o = old[i];
    if (!o) parent.append(n);
    else if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) parent.replaceChild(n, o);
    else if (n.nodeType === 3) { if (o.data !== n.data) o.data = n.data; }
    else {
      for (const a of [...o.attributes]) if (!n.hasAttribute(a.name)) o.removeAttribute(a.name);
      for (const a of [...n.attributes]) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
      morphChildren(o, [...n.childNodes]);
    }
  });
  for (let i = old.length - 1; i >= nodes.length; i--) old[i].remove();
}
function morph(sel, nodes) {
  const key = nodes.map((n) => n.outerHTML).join('');
  if (shown.get(sel) === key) return;
  shown.set(sel, key);
  morphChildren($(sel), nodes);
}

let queued = new Set();
let raf = 0;
function refresh(...parts) {
  for (const p of parts) queued.add(p);
  if (raf) return;
  raf = setTimeout(() => {
    raf = 0;
    const q = queued;
    queued = new Set();
    if (!isOpen || !P.zine) return;
    if (q.has('people')) renderPeople();
    if (q.has('print')) renderPrint();
    if (q.has('sim')) renderSim();
  }, 120);
}

// ---------------------------------------------------------------------------
// who is here and what they are doing

function doing(p) {
  if (p.editing) {
    const f = findEl(p.editing);
    const text = String(f?.el.props.text || '').replace(/\s+/g, ' ').trim();
    return f?.el.type === 'text' ? `typing “${text.length > 34 ? `…${text.slice(-34)}` : text}”` : `editing a ${typeName(f?.el.type)}`;
  }
  if (p.sel) {
    const f = findEl(p.sel);
    if (f) return `has a ${typeName(f.el.type)} selected${f.el.by && f.el.by !== p.name ? ` by ${f.el.by}` : ''}`;
  }
  return p.cursor ? 'looking around' : 'idle';
}

// cursor pictures come with all kinds of empty space around the arrow: crop each to its visible pixels once,
// so every arrow in the list shows at the same size
const arrows = new Map(); // url -> cropped data URL ('' while working on it)
function arrow(url) {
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
      refresh('people');
    };
    img.onerror = () => arrows.set(url, url);
    img.src = url;
  }
  return url;
}

function renderPeople() {
  const rows = [];
  const row = (name, you, p, last) => {
    const n = pageNo(p?.page);
    const where = n ? (n === 'cover' ? n : `p. ${n}`) : '';
    // a click opens the page: one listener on the list (see build), as rows are updated in place
    const el = h(n ? 'button.p-person' : 'div.p-person', { 'data-page': n ? p.page : null, title: n ? (n === "cover" ? "Open the cover" : `Open page ${n}`) : null },
      h('span.p-dot', { className: `p-dot${p?.away ? '' : ' on'}`, title: p?.away ? 'away' : 'active' }),
      h('img.p-arrow', { src: arrow(themeNow(p?.cur, () => refresh('people'))?.roles?.default?.url || '/cursors/default.png'), alt: '' }),
      h('span.p-name', name, you ? h('span.p-dim', ' (you)') : null),
      h('span.p-doing', you && !p.editing && !p.sel ? 'looking at the panel' : doing(p)),
      h('span.p-where', where),
    );
    rows.push(el);
  };
  row(myName(), true, ctx.self(), Date.now());
  const others = [...P.peers.entries()].sort((a, b) => String(a[1].name).localeCompare(String(b[1].name)));
  for (const [id, p] of others) row(p.name || 'anon', false, p, P.seen.get(id));
  morph('#people', rows);
}

// ---------------------------------------------------------------------------
// print

function renderPrint() {
  const s = P.server || {};
  const pr = s.printer || {};
  const prints = s.prints || [];
  const last = prints[prints.length - 1];
  const box = $('#print');
  box.innerHTML = bookletInfo(P.zine.pages.length, P.zine.format || 'A7');
  box.append(h('div.p-printer',
    h('span', h('span.p-dim', 'Printer '), pr.printing ? pr.printer || 'CUPS default' : 'none yet, PDFs only'),
    h('span', h('span.p-dim', 'Each press '), `${s.copies || 1} ${s.copies > 1 ? 'sets' : 'set'}`),
    h('span', h('span.p-dim', 'Last print '), last ? `${clock(last.at)}, ${plural(last.pages, 'page')}` : 'none yet'),
    h('span', h('span.p-dim', 'Waiting '), String(pr.pending || 0)),
    h('a.p-link', { href: `/render.html?zine=${encodeURIComponent(P.zine.id)}&layout=booklet`, target: '_blank', rel: 'noopener' }, 'Preview the print sheets ↗'),
  ));
}

// ---------------------------------------------------------------------------
// simulation: only for the admin

async function simAction(action) {
  const res = await fetch('/api/sim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, name: myName(), bots: 10 }) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) return alert((d.error || 'that did not work.').toLowerCase());
  if (P.server) P.server.sim = d;
  renderSim();
}

function renderSim() {
  const box = $('#sim');
  const admin = P.server?.simAdmin;
  if (!admin || myName() !== admin) return box.replaceChildren();
  const s = P.server.sim || { running: false };
  box.replaceChildren(h('div.p-sim',
    s.running
      ? h('button.accent', { disabled: s.stopping, onclick: () => simAction('stop') }, s.stopping ? 'stopping bots…' : 'stop bots')
      : h('button.accent', { onclick: () => simAction('start') }, 'start bots'),
    // the cover lock: locked, a change to the cover takes two people at once
    h('button', { onclick: () => simAction(s.coverLocked === false ? 'lock' : 'unlock'), title: s.coverLocked === false ? 'anyone can change the cover alone now' : 'changing the cover takes two users at once' },
      s.coverLocked === false ? 'lock cover' : 'unlock cover'),
  ));
}

// ---------------------------------------------------------------------------
// you: name and personal settings

function renderYou() {
  picker = null; // the picker is rebuilt closed
  const s = loadSettings();
  const name = h('input.p-name-input', { value: localStorage.getItem('name') || '', maxLength: 24, placeholder: 'username', autocomplete: 'nickname', spellcheck: false });
  // as wide as the name (Comic Code is monospaced, so characters are 1ch each)
  const fit = () => (name.style.width = `calc(${Math.max(3, name.value.length || 8)}ch + 26px)`); // 26px: 12px padding each side + borders
  name.addEventListener('input', fit);
  fit();
  name.addEventListener('change', () => {
    const v = name.value.trim().slice(0, 24);
    if (!v) return;
    saveName(v);
  });
  const hubUser = ctx.hubUser?.();
  const rows = [
    hubUser
      ? h('div.p-set', h('span', 'username'), h('span.p-hub', h('span', hubUser.username), h('a.p-link', { href: '/auth/logout' }, 'Sign out')))
      : h('label.p-set', h('span', 'username'), name),
    cursorBlock(s.cursorTheme),
  ];
  for (const f of SETTINGS) {
    if (f.type === 'toggle') {
      const cb = h('input', { type: 'checkbox', checked: !!s[f.key] });
      cb.addEventListener('change', () => saveSetting(f.key, cb.checked));
      rows.push(h('label.p-set', h('span', f.label, f.kbd ? h('kbd.p-kbd', f.kbd) : null), cb)); // with its keyboard shortcut
    } else {
      const seg = h('div.seg.p-seg', ...f.options.map(([v, label]) => {
        const b = h('button', { className: s[f.key] === v ? 'on' : '', onclick: () => { saveSetting(f.key, v); renderYou(); } }, label);
        return b;
      }));
      rows.push(h('div.p-set', h('span', f.label), seg));
    }
  }
  $('#you').replaceChildren(...rows);
}

// ---------------------------------------------------------------------------
// cursors: any set from the rw-designer.com cursor library; everyone sees your arrow

function useTheme(slug) {
  saveSetting('cursorTheme', slug || null); // the editor applies it and tells the others
}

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

function cursorBlock(slug) {
  const img = h('img.p-cur-teaser', { alt: '' });
  const btn = h('button.ghost.tiny.p-cur-btn', { type: 'button', 'aria-haspopup': 'listbox' }, 'Customize your cursor', h('kbd.p-kbd', 'c'));
  const text = h('div.p-cur-text');
  const grid = h('div.p-cur-grid', { role: 'listbox', 'aria-label': 'Cursors' });
  const search = h('input.p-cur-search', { type: 'search', placeholder: 'Search', 'aria-label': 'Search cursors', spellcheck: false });
  const pop = h('div.p-cur-pop', grid, search);
  const pick = h('div.p-cur-pick', img, pop);
  const show = (t) => {
    img.src = t ? `/api/cursors/teaser/${t.slug}.png` : '/cursors/default@2x.png';
    img.onerror = () => (img.src = t?.roles.default.url || '/cursors/default.png');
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
        slug ? tile(slug, mine?.title || slug, `/api/cursors/teaser/${slug}.png`) : tile(null, 'WinClassic Silver', '/cursors/default@2x.png'),
        ...(slug ? [tile(null, 'WinClassic Silver', '/cursors/default@2x.png')] : []),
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

// ---------------------------------------------------------------------------
// mounting, opening, and the editor's messages

async function loadServer() {
  P.server = await fetch('/api/panel').then((r) => r.json()).catch(() => P.server);
  refresh('print', 'sim');
}

const ALL = ['people', 'print', 'sim'];

function build() {
  root = h('div', { id: 'dash', role: 'dialog', 'aria-label': 'Panel', 'aria-hidden': 'true' },
    h('div.p-main',
      h('div.p-row',
        h('section.p-card.p-live',
          h('div', { id: 'people', onclick: (e) => { const r = e.target.closest('[data-page]'); if (r) openPage(r.dataset.page); } }),
          h('div', { id: 'sim' }), // the admin's buttons, in their own strip under the list
        ),
        h('section.p-card.p-you', h('div', { id: 'you' })),
      ),
      h('section.p-card', h('div', { id: 'print' })),
    ),

  );
  document.body.append(root);
  // blend in one after the other, like a tracklist
  [...root.querySelectorAll('.p-card')].forEach((c, i) => c.style.setProperty('--i', i));
  // C: straight into the cursor picker, and again out of it (opening the panel if needed; not ⌘C, and not while typing)
  addEventListener('keydown', (e) => {
    if ((e.key !== 'c' && e.key !== 'C') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.body.classList.contains('mag-open')) return; // not over the magazine
    const t = e.target;
    if (t.isContentEditable || t.matches?.('input:not([type=checkbox]):not([type=radio]), textarea, select')) return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    if (picker) { clearTimeout(pickerTimer); return picker.close(); } // C again closes it (the panel stays)
    openCursorPicker();
  });
  // Tab opens and closes it (not while typing in a field, where it moves focus as usual)
  addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
    if (document.body.classList.contains('mag-open')) return;
    const t = e.target;
    if (t.isContentEditable || t.matches?.('input:not([type=checkbox]):not([type=radio]), textarea, select')) return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    togglePanel();
  });
  // an open cursor picker closes on a click anywhere else
  addEventListener('pointerdown', (e) => {
    if (picker && !picker.el.contains(e.target) && !e.target.closest('.p-cur')) picker.close();
  }, true);
  // Esc closes it, also with a checkbox or button in it focused (not while typing in a field)
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isOpen || document.querySelector('dialog[open]')) return;
    if (picker) { e.preventDefault(); return picker.close(); }
    if (e.target.matches?.('input:not([type=checkbox]):not([type=radio]), textarea')) return e.target.blur();
    e.preventDefault();
    closePanel();
  });
  // the pages behind keep scrolling: the wheel goes to them unless a list in a panel (or the panel itself, when
  // it is taller than the window) has something to scroll
  root.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return; // pinch zoom
    for (let el = e.target; el && el !== root; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return;
    }
    const down = e.deltaY > 0;
    if (root.scrollHeight > root.clientHeight + 1 && (down ? root.scrollTop + root.clientHeight < root.scrollHeight - 1 : root.scrollTop > 0)) return;
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
    e.preventDefault();
    document.getElementById('stage')?.scrollBy({ left: e.deltaX * k, top: e.deltaY * k });
  }, { passive: false });
  // a click anywhere but on a panel closes it
  let downOutside = false;
  const outside = (e) => !e.target.closest('.p-card, #sim');
  root.addEventListener('pointerdown', (e) => (downOutside = outside(e)));
  root.addEventListener('click', (e) => {
    if (downOutside && outside(e)) closePanel();
  });
  // line up with the pages (the stage), not the window: the stage may have a scrollbar
  const fitStage = () => {
    const st = document.getElementById('stage');
    if (!st) return;
    const r = st.getBoundingClientRect();
    root.style.left = `${r.left}px`;
    root.style.width = `${st.clientWidth}px`;
    // a little narrower than the sheets, so they show on both sides
    const sheets = st.querySelector('.spread-pages');
    if (sheets) root.style.setProperty('--sheets', `${sheets.getBoundingClientRect().width}px`);
  };
  addEventListener('resize', fitStage);
  root.fitStage = fitStage;
  onSettingsChange(() => { if (isOpen) { renderYou(); refresh('people', 'sim'); } });
  setInterval(() => refresh('people'), 10000);
}

/** Called once by the editor. */
export function mountPanel(context) {
  ctx = context;
  build();
}

// hint the compositor only while the panels animate
let movingTimer = 0;
function moving() {
  root.classList.add('moving');
  clearTimeout(movingTimer);
  movingTimer = setTimeout(() => root.classList.remove('moving'), 700);
}

let pickerTimer = 0;
export function openCursorPicker() {
  // panel first, then the picker once the panel has landed (its cursors load meanwhile)
  const wait = isOpen ? 0 : 340;
  if (!lib.installed) moreCursors();
  openPanel();
  clearTimeout(pickerTimer);
  pickerTimer = setTimeout(() => {
    const btn = $('#you .p-cur-btn');
    if (isOpen && btn && !btn.closest('.p-cur')?.querySelector('.p-cur-pick.open')) btn.click();
  }, wait);
}

export function openPanel() {
  if (isOpen) return;
  isOpen = true;
  root.fitStage();
  moving();
  root.classList.add('open');
  root.setAttribute('aria-hidden', 'false');
  document.body.classList.add('dash-open');
  renderYou();
  refresh(...ALL);
  loadServer();
  ctx.onToggle?.(true);
}

export function closePanel() {
  if (!isOpen) return;
  isOpen = false;
  moving();
  root.classList.remove('open');
  root.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('dash-open');
  ctx.onToggle?.(false);
}

export const togglePanel = () => (isOpen ? closePanel() : openPanel());
export const panelOpen = () => isOpen;

/** Every message the editor gets from the server, after the editor has handled it. */
export function panelMessage(msg) {
  switch (msg.t) {
    case 'hello':
    case 'nack':
      refresh(...ALL);
      break;
    case 'op':
      refresh('people', ...(msg.op.t.startsWith('page.') || msg.op.t === 'zine.format' ? ['print'] : []));
      break;
    case 'presence':
      P.seen.set(msg.id, Date.now());
      refresh('people');
      break;
    case 'leave':
      refresh('people');
      break;
    case 'printed':
      if (isOpen) loadServer();
      break;
    case 'sim':
      if (P.server) P.server.sim = msg;
      refresh('sim');
      break;
  }
}

/** Your own edits (the editor applies them before the server echoes them). */
export function panelLocal(op) {
  if (!isOpen) return;
  refresh('people', ...(op.t.startsWith('page.') || op.t === 'zine.format' ? ['print'] : []));
}
