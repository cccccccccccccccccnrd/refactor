// The panel, floating over the editor (the panel button in the toolbar, or /#panel). It reads the editor's
// own state: what a print takes (with the cut-and-fold steps), who is here and what they're doing, what
// happened lately, and your own settings.

import { emit, h, pageNumberText } from './core.js';
import { bookletInfo, bookletPages } from './booklet-info.js';
import { SETTINGS, loadSettings, saveSetting, saveName, onSettingsChange } from './settings.js';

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
    if (q.has('cover')) renderCover();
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

function renderPeople() {
  const rows = [];
  const row = (name, you, p, last) => {
    const n = pageNo(p?.page);
    const where = n ? (n === 'cover' ? n : `p. ${n}`) : '';
    // a click opens the page: one listener on the list (see build), as rows are updated in place
    const el = h(n ? 'button.p-person' : 'div.p-person', { 'data-page': n ? p.page : null, title: n ? (n === "cover" ? "Open the cover" : `Open page ${n}`) : null },
      h('span.p-dot', { className: `p-dot${p?.away ? '' : ' on'}`, title: p?.away ? 'away' : 'active' }),
      h('span.p-badges'),
      h('span.p-name', name, you ? h('span.p-dim', ' (you)') : null),
      h('span.p-doing', you && !p.editing && !p.sel ? 'looking at the panel' : doing(p)),
      h('span.p-where', where),
    );
    emit(ctx.reg, 'person', el.querySelector('.p-badges'), p, () => refresh('people'));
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
  // the top bar: what a print makes, and on the right THE print button, shiny but only pressable at the station
  const lead = box.querySelector('.bk-lead');
  const top = h('div.p-print-top');
  lead.before(top); // in place first: building the bar around the lead would take it out before it could be replaced
  top.append(lead, h('span.p-station',
    h('span.p-dim', 'print button at station only'), h('button.accent.p-print-btn', { type: 'button', disabled: true }, 'Print'),
    // Preview: the finished zine in magazine mode, through its button in the toolbar (outside the panel, so not $),
    // which closes the panel
    h('button.p-preview', { type: 'button', title: 'Preview the finished zine (M)', onclick: () => document.getElementById('mag-btn')?.click() }, 'Preview'),
    // File: the PDF exactly as it goes to the printer (rendered by the server, see Printer.preview)
    h('button', { type: 'button', title: 'The print sheets, as they go to the printer', onclick: () => window.open(`/api/pdf/${encodeURIComponent(P.zine.id)}/refactor-${Math.floor(Date.now() / 1000)}.pdf`, '_blank', 'noopener') }, 'File')));
  box.append(h('div.p-printer',
    h('span', h('span.p-dim', 'Printer '), pr.printing ? pr.printer || 'CUPS default' : 'none yet, PDFs only'),
    h('span', h('span.p-dim', 'Pages '), `${P.zine.pages.length}/${s.maxPages || 100} (${bookletPages(P.zine.pages.length) / 4} A4)`), // A4: sheets of paper, printed on both sides; the limit: as many as the stapler goes through
    h('span', h('span.p-dim', 'Last print '), last ? `${clock(last.at)}, ${plural(last.pages, 'page')}` : 'none yet'),
    h('span', h('span.p-dim', 'Waiting '), String(pr.pending || 0)),
  ));
}

function renderCover() {
  const box = $('#cover-admin');
  if (!ctx.api.admin || !P.server) return box.replaceChildren();
  const locked = P.server.coverLocked;
  const toggle = async () => {
    const res = await fetch('/api/cover', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ locked: !locked }) });
    if (!res.ok) ctx.api.toast('Could not change the cover lock');
  };
  box.replaceChildren(h('button', { onclick: toggle, title: locked ? 'changing the cover takes two users at once' : 'anyone can change the cover alone now' },
    locked ? 'unlock cover' : 'lock cover'));
}

// ---------------------------------------------------------------------------
// you: name and personal settings

function renderYou() {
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
  const rows = [
    h('label.p-set.p-set-name', h('span', 'username'), name),
  ];
  emit(ctx.reg, 'settingsRows', rows, s);
  const settings = h('div.p-settings');
  for (const f of SETTINGS) {
    if (f.type === 'toggle') {
      const cb = h('input', { type: 'checkbox', checked: !!s[f.key] });
      cb.addEventListener('change', () => saveSetting(f.key, cb.checked));
      settings.append(h('label.p-set', h('span', f.label, f.kbd ? h('kbd.p-kbd', f.kbd) : null), cb)); // with its keyboard shortcut
    } else {
      const seg = h('div.seg.p-seg', ...f.options.map(([v, label]) => {
        const b = h('button', { className: s[f.key] === v ? 'on' : '', onclick: () => { saveSetting(f.key, v); renderYou(); } }, label);
        return b;
      }));
      settings.append(h('div.p-set', h('span', f.label), seg));
    }
  }
  $('#you').replaceChildren(...rows, settings);
}

// ---------------------------------------------------------------------------
// mounting, opening, and the editor's messages

async function loadServer() {
  P.server = await fetch('/api/panel').then((r) => r.json()).catch(() => P.server);
  refresh('print', 'cover');
}

const ALL = ['people', 'print', 'cover'];

function build() {
  root = h('div', { id: 'dash', role: 'dialog', 'aria-label': 'Panel', 'aria-hidden': 'true' },
    h('div.p-main',
      h('div.p-row',
        h('section.p-card.p-live',
          h('div', { id: 'people', onclick: (e) => { const r = e.target.closest('[data-page]'); if (r) openPage(r.dataset.page); } }),
          h('div.p-strip', { id: 'admin-controls', hidden: true },
            h('div.p-admin-bar', h('div', { id: 'cover-admin' }))),
        ),
        h('section.p-card.p-you', h('div', { id: 'you' })),
      ),
      h('section.p-card', h('div', { id: 'print' })),
    ),
  );
  document.body.append(root);
  emit(ctx.reg, 'panel', $('.p-main'), $('#admin-controls'));
  ctx.api.on('disconnect', () => { $('#admin-controls').hidden = true; });
  // blend in one after the other, like a tracklist
  [...root.querySelectorAll('.p-card')].forEach((c, i) => c.style.setProperty('--i', i));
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
  // Esc closes it, also with a checkbox or button in it focused (not while typing in a field)
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isOpen || document.querySelector('dialog[open]')) return;
    if (e.defaultPrevented) return;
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
  const outside = (e) => !e.target.closest('.p-card');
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
  onSettingsChange(() => { if (isOpen) { renderYou(); refresh('people', 'cover'); } });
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
  emit(ctx.reg, 'panelClose');
}

export const togglePanel = () => (isOpen ? closePanel() : openPanel());
export const panelOpen = () => isOpen;

/** Every message the editor gets from the server, after the editor has handled it. */
export function panelMessage(msg) {
  switch (msg.t) {
    case 'hello':
      $('#admin-controls').hidden = !ctx.api.admin;
      refresh(...ALL);
      break;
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
    case 'cover':
      if (P.server) P.server.coverLocked = msg.locked;
      refresh('cover');
      break;
  }
}

/** Your own edits (the editor applies them before the server echoes them). */
export function panelLocal(op) {
  if (!isOpen) return;
  refresh('people', ...(op.t.startsWith('page.') || op.t === 'zine.format' ? ['print'] : []));
}
