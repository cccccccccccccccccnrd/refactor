// The editor.
import { SETTINGS, loadSettings, onSettingsChange, saveSetting } from './settings.js';
import { mountPanel, openPanel, closePanel, togglePanel, panelOpen, panelMessage, panelLocal } from './panel.js';
import {
  PAGE, h, createRegistry, setFormat, baseApi, loadPlugins, emit,
  renderPage, invalidate, applyOp, patchKeys, findPage, findElement, uid, coverIds, touchesCover, placeColophon, contributors, placeContributors, placeFolio, pageNumberText,
} from './core.js';

const $ = (s) => document.querySelector(s);
const PX_PER_MM = 96 / 25.4;
const COLORS = ['#ff3b6b', '#ff8a00', '#e6c200', '#2bd96b', '#00c2d1', '#3d7bff', '#a35cff', '#ff4fd8'];

const reg = createRegistry();
const api = baseApi(reg, 'editor');
window.zine = api; // handy in the devtools console

const S = {
  zine: null,
  pageId: sessionStorage.getItem('page'),
  sel: null, // selected element id
  editing: null, // { id, cleanup }
  me: {
    id: null,
    name: localStorage.getItem('name') || '',
    color: localStorage.getItem('color') || COLORS[Math.floor(Math.random() * COLORS.length)],
  },
  peers: new Map(), // id -> presence
  ws: null,
  connected: false,
  seq: 0,
  pending: new Map(), // elId -> Map(key -> count): local edits the server hasn't echoed yet
  outbox: [],
  throttled: new Map(), // elId -> { page, patch }
  scale: 1,
  zoom: 'true', // 1:1: pages as big as they print
  drag: null,
  print: {},
  reloadWanted: false,
};
localStorage.setItem('color', S.me.color);

// personal settings (changed on /panel, applied live)
let settings = loadSettings();
function applySettings() {
  const b = document.body.classList;
  b.toggle('no-margins', !settings.margins);
  b.remove('no-motion'); // animations are always on now (the setting is gone)
  emit(reg, 'settings', settings);
}

// ---------------------------------------------------------------------------
// Plugin API (editor part). See README for the full list.

// (defineProperties, not Object.assign, so the getters stay live)
Object.defineProperties(api, Object.getOwnPropertyDescriptors({
  get state() { return S.zine; },
  get admin() { return S.connected && S.admin; },
  get settings() { return settings; },
  registerSetting: (field) => SETTINGS.push(field),
  saveSetting,
  openPanel, closePanel, panelOpen,
  refreshOverlay() {
    schedule('overlay');
    if (mag?.magOpen()) mag.magPeers();
  },
  get user() { return { ...S.me }; },
  peers: () => [...S.peers.entries()].map(([id, p]) => ({ id, ...p })),
  currentPage: () => findPage(S.zine, S.pageId),
  visiblePageId,
  renderPreview(node, doc, i) {
    renderPage(node, doc.pages[i], reg, { mode: 'print', api });
    placeFolio(node, i, doc.pages.length);
    if (i === 1) placeContributors(node, contributors(doc));
  },
  selection: () => (S.sel ? findElement(S.zine, S.sel)?.el ?? null : null),
  select,
  goToPage,
  add: addElement,
  update,
  remove: removeElement,
  op: submit,
  upload,
  toast,
  pickFiles,
  send: (plugin, data) => sendRaw({ t: 'plugin', plugin, data }),
  addTool(tool) {
    reg.tools.push(tool);
    if (S.zine) buildToolbar();
  },
  addDropHandler(fn) { reg.dropHandlers.push(fn); },
  /** Convert a pointer event to page millimetres */
  eventToMm: toMm,
}));

// ---------------------------------------------------------------------------
// Networking

function sendRaw(msg) {
  if (S.ws?.readyState === 1) {
    if (msg.t === 'op' || msg.t === 'plugin') msg.epoch = S.zine?.epoch;
    S.ws.send(JSON.stringify(msg));
    return true;
  }
  return false;
}

let backoff = 500;
function connect(zineId) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?zine=${encodeURIComponent(zineId)}`);
  S.ws = ws;
  ws.onopen = () => (backoff = 500);
  ws.onmessage = (e) => onMessage(JSON.parse(e.data));
  ws.onclose = () => {
    S.connected = false;
    emit(reg, 'disconnect');
    setConn();
    setTimeout(() => connect(zineId), backoff);
    backoff = Math.min(backoff * 2, 8000);
  };
}

function onMessage(msg) {
  handleMessage(msg);
  panelMessage(msg);
}

function resetDocument(doc) {
  mag?.closeMag();
  try { S.editing?.cleanup?.(); } catch (error) { console.error(error); }
  if (S.outbox.length || S.throttled.size) {
    // Never replay offline edits onto a different document history.
    try {
      sessionStorage.setItem(`refactor:recovery:${doc.id}`, JSON.stringify(S.zine));
      toast('Unsent work saved in this tab’s session storage', 6000);
    } catch { toast('Could not save unsent work from before the restore', 6000); }
  }
  S.editing = S.drag = S.sel = null;
  S.throttled.clear();
  S.pending.clear();
  S.outbox.length = H.undo.length = H.redo.length = 0;
  S.zine = doc;
  setFormat(doc.format);
  if (!findPage(doc, S.pageId)) S.pageId = doc.pages[0].id;
  presence.cursor = null;
  resetDoc();
  layout();
  fullRender();
  sendPresenceNow();
  emit(reg, 'reset', api);
  toast('The host restored a version');
}

function handleMessage(msg) {
  switch (msg.t) {
    case 'hello': {
      const first = !S.zine;
      if (!first && S.zine.epoch !== msg.zine.epoch) resetDocument(msg.zine);
      S.me.id = msg.id;
      S.admin = msg.admin === true;
      S.zine = msg.zine;
      setFormat(S.zine.format);
      S.pending.clear();
      S.peers = new Map(msg.peers.map((p) => [p.id, p]));
      S.print = msg.print;
      S.build = msg.build || '';
      S.nextPrint = msg.nextPrint;
      S.coverLocked = msg.coverLocked !== false;
      S.connected = true;
      if (!findPage(S.zine, S.pageId)) S.pageId = S.zine.pages[0].id;
      if (S.sel && !findElement(S.zine, S.sel)) S.sel = null;
      setConn();
      sendPresence(true);
      // replay edits made while offline
      const outbox = S.outbox.splice(0);
      for (const op of outbox) {
        try { submit(op); } catch {}
      }
      emit(reg, 'connect', api);
      if (first) onFirstLoad();
      else {
        resetDoc();
        fullRender();
      }
      break;
    }
    case 'reset':
      resetDocument(msg.zine);
      break;
    case 'op':
      receiveOp(msg);
      if (mag?.magOpen()) {
        // the magazine draws changed pages again from the editor's (live); pages added, removed or moved: it rebinds
        if (msg.op.t.startsWith('page.')) { mag.magPageChanged(null); }
        else { mag.magPageChanged(msg.op.page); if (msg.op.to) mag.magPageChanged(msg.op.to); }
      }
      break;
    case 'nack':
      console.warn('server rejected op:', msg.error);
      toast(`Couldn't do that: ${msg.error}`);
      S.zine = msg.zine;
      setFormat(S.zine.format);
      S.pending.clear();
      if (!findPage(S.zine, S.pageId)) S.pageId = S.zine.pages[0].id;
      if (S.sel && !findElement(S.zine, S.sel)) select(null);
      fullRender();
      break;
    case 'presence': {
      const prev = S.peers.get(msg.id);
      const peer = { ...prev, ...msg.p };
      S.peers.set(msg.id, peer);
      schedule('overlay');
      if (!prev || prev.name !== peer.name || prev.page !== peer.page || prev.away !== peer.away || prev.view !== peer.view) schedule('peers');
      if (mag?.magOpen()) mag.magPeers();
      emit(reg, 'peers', api.peers());
      break;
    }
    case 'leave':
      S.peers.delete(msg.id);
      schedule('overlay', 'peers', 'thumbs');
      if (mag?.magOpen()) mag.magPeers();
      emit(reg, 'peers', api.peers());
      break;
    case 'plugins':
      S.reloadWanted = true;
      maybeReload();
      break;
    case 'cover':
      S.coverLocked = !!msg.locked;
      toast(S.coverLocked ? 'the cover is locked again: it takes two' : 'the cover is unlocked: anyone can change it');
      break;
    case 'printed':
      // printing happens on the print box itself (its hardware button), never from a browser
      {
        if (msg.no) { S.nextPrint = msg.no + 1; renderColophon(); }
        const what = S.print?.layout === 'a6' ? `the zine (${msg.pages} pages)` : `${msg.zines || 4} zines (${msg.pages} pages)`;
        toast(msg.printed ? `Printing ${what} 🖨` : `Rendered ${what} to PDF`);
      }
      break;
    case 'plugin':
      emit(reg, `plugin:${msg.plugin}`, msg.data);
      break;
  }
}

function setConn() {
  const c = $('#conn');
  c.className = S.connected ? 'on' : 'off';
  document.body.classList.toggle('offline', !S.connected);
  renderOnline();
}

// how many editors are online, me included
const activePeers = () => [...S.peers.values()].filter((p) => !p.away);
function renderOnline() {
  const n = activePeers().length + 1;
  const o = $('#online');
  const count = S.connected ? String(n) : '–';
  if (o.textContent !== count) o.textContent = count;
  if ($('#who').classList.contains('show')) renderWho();
}

// the tooltip under the dot and the number: who is connected, and where they are
function renderWho() {
  const pageNo = (id) => {
    const i = S.zine ? S.zine.pages.findIndex((p) => p.id === id) : -1;
    return i < 0 ? '' : i < 2 ? 'cover' : `p. ${pageNumberText(i)}`;
  };
  const who = $('#who');
  const peers = activePeers();
  const n = peers.length + 1;
  const title = S.connected ? `${n} ${n === 1 ? 'user' : 'users'} online` : 'Offline — reconnecting…';
  if (!who.firstChild) who.append(h('h2'));
  if (who.firstChild.textContent !== title) who.firstChild.textContent = title;

  // Keep the hovered button alive when someone changes pages.
  function row(index, name, page, jump) {
    const tag = jump ? 'button' : 'div';
    let el = who.children[index];
    if (el?.localName !== tag) {
      const next = h(tag + '.who-row', h('span.who-name', name, index === 1 ? h('span.who-me', ' (you)') : null), h('span.who-where'));
      if (jump) next.onclick = () => goToPage(next.dataset.page);
      if (el) el.replaceWith(next);
      else who.append(next);
      el = next;
    }
    const label = el.firstChild.firstChild;
    if (label.data !== name) label.data = name;
    if (jump && el.dataset.page !== page) el.dataset.page = page;
    const where = pageNo(page);
    if (el.lastChild.textContent !== where) el.lastChild.textContent = where;
  }
  row(1, S.me.name || 'anon', S.pageId, false);
  peers.forEach((p, i) => row(i + 2, p.name || 'anon', p.page, p.page && p.view !== 'panel'));
  while (who.children.length > n + 1) who.lastChild.remove();
}

function showWho(on) {
  const who = $('#who');
  clearTimeout(showWho.t);
  if (!on) return (showWho.t = setTimeout(() => who.classList.remove('show'), 160));
  renderWho();
  const r = $('#presence').getBoundingClientRect();
  who.style.left = `${Math.round(r.left + r.width / 2)}px`;
  who.style.top = `${Math.round($('#bar').getBoundingClientRect().bottom + 8)}px`;
  who.classList.add('show');
}

function maybeReload() {
  if (!S.reloadWanted || S.editing || S.drag) return;
  toast('Plugins changed — reloading…');
  setTimeout(() => location.reload(), 700);
}

// ---------------------------------------------------------------------------
// Ops: applied locally right away, confirmed by the server echo.
// While a local edit to a field is unconfirmed, remote edits to that same field are ignored;
// since everyone applies ops in server order, all clients converge (last writer wins per field).

// --- the cover takes two (see touchesCover in core.js)
// someone else, not away, with their pointer on the cover; for a drop: dragging there too
function company({ dragging = false } = {}) {
  const cover = coverIds(S.zine);
  return [...S.peers.values()].some((p) => !p.virtual && !p.away && cover.includes(p.cursor?.page) && (!dragging || p.drag));
}
let coverToastAt = 0;
function coverToast(msg = 'the cover is locked: it takes two. drag things onto it together with another user') {
  if (Date.now() - coverToastAt < 2500) return;
  coverToastAt = Date.now();
  toast(msg, 3600);
}
// alone, nothing on the cover changes, except while dragging (a drop alone is put back in onPointerUp)
function coverBlocked(op) {
  return S.coverLocked && !S.drag && !S.coverRevert && touchesCover(S.zine, op) && !company();
}

function submit(op, { inverse } = {}) {
  if (coverBlocked(op)) { coverToast(); return false; }
  if (op.t === 'el.add' && !op.el.at) op.el = { ...op.el, at: Date.now() }; // the server stamps its own; this is for my copy
  recordHistory(op, inverse);
  applyOp(S.zine, op);
  if (op.t === 'el.update') {
    let m = S.pending.get(op.id);
    if (!m) S.pending.set(op.id, (m = new Map()));
    for (const k of patchKeys(op.patch)) m.set(k, (m.get(k) || 0) + 1);
  }
  if (!sendRaw({ t: 'op', op, seq: ++S.seq })) S.outbox.push(op);
  afterOp(op, true);
  panelLocal(op);
}

function receiveOp({ op, from }) {
  if (from && from === S.me.id) {
    if (op.t !== 'el.update') return; // already applied locally
    const m = S.pending.get(op.id);
    const skip = new Set();
    for (const k of patchKeys(op.patch)) {
      const n = (m?.get(k) || 1) - 1;
      if (n > 0) { m.set(k, n); skip.add(k); } // a newer local edit is still in flight
      else m?.delete(k);
    }
    if (m && m.size === 0) S.pending.delete(op.id);
    applyOp(S.zine, op, skip); // picks up server-side clamping
  } else {
    const m = op.t === 'el.update' ? S.pending.get(op.id) : null;
    applyOp(S.zine, op, m ? new Set(m.keys()) : null);
  }
  afterOp(op, false);
}

function afterOp(op, local) {
  if (op.t === 'zine.format') {
    // a new page size: everything is laid out again
    setFormat(S.zine.format);
    layout();
    resetDoc();
    fullRender();
    requestAnimationFrame(centerPage);
    if (!local) toast(`pages are ${PAGE.name.toLowerCase()} now`);
  }
  if (!findPage(S.zine, S.pageId)) goToPage(S.zine.pages[0].id);
  if (S.sel && !findElement(S.zine, S.sel)) select(null);
  if (S.editing && !findElement(S.zine, S.editing.id)) endEdit();
  const structural = op.t.startsWith('page.') || op.t === 'el.transfer';
  schedule('page', 'overlay', 'inspector', 'thumbs', ...(structural ? ['pagelist'] : []));
  emit(reg, 'op', op, { local });
}

function locate(id) {
  const f = findElement(S.zine, id);
  if (!f) throw new Error(`no element ${id}`);
  return f;
}

/** Change an element. throttle: true batches rapid changes (dragging, typing) to ~15/s. */
function update(id, patch, { throttle = false } = {}) {
  const { page } = locate(id);
  const local = { t: 'el.update', page: page.id, id, patch };
  if (!throttle) {
    const queued = S.throttled.get(id);
    if (queued) {
      S.throttled.delete(id);
      const before = mergePatch(beforePatch(id, patch), queued.before);
      patch = mergePatch(queued.patch, patch);
      return submit({ t: 'el.update', page: page.id, id, patch }, { inverse: { t: 'el.update', page: page.id, id, patch: before } });
    }
    return submit({ t: 'el.update', page: page.id, id, patch });
  }
  const before = beforePatch(id, patch);
  applyOp(S.zine, local);
  const queued = S.throttled.get(id);
  if (queued) {
    queued.patch = mergePatch(queued.patch, patch);
    queued.before = mergePatch(before, queued.before); // the oldest value of each key wins
  } else {
    S.throttled.set(id, { page: page.id, patch, before });
    setTimeout(() => flush(id), 70);
  }
  schedule('page', 'overlay', 'inspector', 'thumbs');
}

function flush(id) {
  const q = S.throttled.get(id);
  if (!q) return;
  S.throttled.delete(id);
  const f = findElement(S.zine, id);
  if (f) submit({ t: 'el.update', page: f.page.id, id, patch: q.patch }, { inverse: { t: 'el.update', page: f.page.id, id, patch: q.before } });
}

// ---------------------------------------------------------------------------
// Undo / redo (⌘Z, ⇧⌘Z). Each person undoes their own changes: every op I make is recorded with
// its inverse, and undoing sends the inverses as new ops, so everyone sees it like any other edit.
// One drag, one typing session, or the ops of one action (like adding a spread) are one step;
// quick repeats on the same element and properties (sliders, nudging) fold into one step too.

const H = { undo: [], redo: [], replaying: false, tick: null };
const HISTORY_MAX = 200;

/** The current values of the keys `patch` is about to change: the patch that puts them back. */
function beforePatch(id, patch) {
  const el = findElement(S.zine, id)?.el;
  const out = {};
  if (!el) return out;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'props') {
      out.props = {};
      for (const pk of Object.keys(v || {})) out.props[pk] = el.props[pk] === undefined ? null : structuredClone(el.props[pk]);
    } else out[k] = el[k];
  }
  return out;
}

function inverseOf(op) {
  switch (op.t) {
    case 'el.add': return { t: 'el.remove', page: op.page, id: op.el.id };
    case 'el.remove': {
      const el = findPage(S.zine, op.page)?.elements.find((e) => e.id === op.id);
      return el && { t: 'el.add', page: op.page, el: structuredClone(el) };
    }
    case 'el.update': return { t: 'el.update', page: op.page, id: op.id, patch: beforePatch(op.id, op.patch) };
    case 'el.transfer': return { t: 'el.transfer', page: op.to, to: op.page, id: op.id };
    case 'page.add': return { t: 'page.remove', id: op.id };
    case 'page.remove': {
      const i = S.zine.pages.findIndex((p) => p.id === op.id);
      return i < 0 ? null : { t: 'page.add', id: op.id, after: S.zine.pages[i - 1]?.id ?? null, elements: structuredClone(S.zine.pages[i].elements) };
    }
    case 'page.move': {
      const i = S.zine.pages.findIndex((p) => p.id === op.id);
      return i < 0 ? null : { t: 'page.move', id: op.id, index: i };
    }
    default: return null; // zine.title and plugin ops are not undoable
  }
}

const updateKey = (op) => op.t === 'el.update' && `${op.id}:${patchKeys(op.patch).sort().join(',')}`;

function recordHistory(op, inverse) {
  if (H.replaying) return;
  const inv = inverse || inverseOf(op);
  if (!inv) return;
  // ops of one gesture share a tag: the drag, the edit session, or else the current task
  const tag = S.drag || S.editing || H.tick || (H.tick = {});
  queueMicrotask(() => (H.tick = null));
  const last = H.undo[H.undo.length - 1];
  const key = updateKey(op);
  const now = Date.now();
  if (last && last.tag === tag) last.inv.push(inv);
  else if (last && key && !S.drag && last.key === key && now - last.t < 1500) { /* same thing again: keep the oldest values */ }
  else {
    H.undo.push({ tag, key, inv: [inv], t: now });
    if (H.undo.length > HISTORY_MAX) H.undo.shift();
  }
  if (H.undo.length) H.undo[H.undo.length - 1].t = now;
  H.redo.length = 0;
}

/** Can this op still be applied? (others may have deleted things in the meantime) */
function stillApplies(op) {
  const page = (id) => findPage(S.zine, id);
  const has = (pid, id) => !!page(pid)?.elements.some((e) => e.id === id);
  switch (op.t) {
    case 'el.add': return !!page(op.page) && !findElement(S.zine, op.el.id);
    case 'el.update': return has(op.page, op.id) && !lockedBy(op.id);
    case 'el.remove': return has(op.page, op.id) && !lockedBy(op.id);
    case 'el.transfer': return has(op.page, op.id) && !!page(op.to);
    case 'page.add': return !page(op.id);
    case 'page.remove': return !!page(op.id) && S.zine.pages.length > 2;
    case 'page.move': return !!page(op.id);
    default: return false;
  }
}

function undo(redo = false) {
  const from = redo ? H.undo : H.redo;
  const stack = redo ? H.redo : H.undo;
  for (const id of [...S.throttled.keys()]) flush(id);
  const step = stack.pop();
  if (!step) return toast(redo ? 'Nothing to redo' : 'Nothing to undo');
  if (S.editing) endEdit();
  const back = [];
  H.replaying = true;
  try {
    for (const op of [...step.inv].reverse()) {
      if (!stillApplies(op)) continue;
      const inv = inverseOf(op);
      submit(op);
      if (inv) back.push(inv);
    }
  } finally {
    H.replaying = false;
  }
  if (back.length) from.push({ tag: {}, key: null, inv: back, t: 0 });
  else if (step.inv.length) toast('Someone else changed that in the meantime');
  // show what changed: the element if it is still there, or else the page
  const op = step.inv[0];
  const elId = op.el?.id || op.id;
  const f = op.t.startsWith('el.') && findElement(S.zine, elId);
  if (f) {
    if (f.page.id !== S.pageId) goToPage(f.page.id);
    select(elId);
  } else if (op.t.startsWith('page.') && findPage(S.zine, op.id)) goToPage(op.id);
}

function mergePatch(a, b) {
  const out = { ...a, ...b };
  if (a.props || b.props) out.props = { ...a.props, ...b.props };
  return out;
}

function addElement(type, overrides = {}) {
  const def = reg.types.get(type);
  if (!def) throw new Error(`unknown element type ${type}`);
  const page = api.currentPage();
  const base = def.create ? def.create({ at: overrides.at }) : {};
  const w = overrides.w ?? base.w ?? 40;
  const hh = overrides.h ?? base.h ?? 20;
  const at = overrides.at;
  const maxZ = Math.max(0, ...page.elements.map((e) => e.z || 0));
  const el = {
    id: uid(),
    type,
    x: round(overrides.x ?? (at ? at.x - w / 2 : (PAGE.w - w) / 2)),
    y: round(overrides.y ?? (at ? at.y - hh / 2 : (PAGE.h - hh) / 2)),
    w,
    h: hh,
    rot: overrides.rot ?? base.rot ?? 0,
    z: maxZ + 1,
    props: { ...base.props, ...overrides.props },
    by: S.me.name,
  };
  if (submit({ t: 'el.add', page: page.id, el }) === false) return null;
  select(el.id);
  return el;
}

function removeElement(id) {
  const { page } = locate(id);
  S.throttled.delete(id);
  if (S.editing?.id === id) endEdit();
  submit({ t: 'el.remove', page: page.id, id });
}

function duplicate(id, toPage) {
  const { el } = locate(id);
  const page = toPage || api.currentPage();
  const maxZ = Math.max(0, ...page.elements.map((e) => e.z || 0));
  const copy = { ...structuredClone(el), id: uid(), x: el.x + (toPage ? 0 : 4), y: el.y + (toPage ? 0 : 4), z: maxZ + 1, by: S.me.name };
  if (submit({ t: 'el.add', page: page.id, el: copy }) !== false) select(copy.id);
}

const round = (v, step = 0.1) => +(Math.round(v / step) * step).toFixed(2);

// ---------------------------------------------------------------------------
// Spreads: pages always come in pairs (0+1, 2+3, …) and the first pair is the cover.

const pageIndex = (id) => S.zine.pages.findIndex((p) => p.id === id);
const spreadPages = (s) => S.zine.pages.slice(s * 2, s * 2 + 2);
const spreadCount = () => Math.ceil(S.zine.pages.length / 2);
const spreadLabel = (s) => (s === 0 ? 'cover' : `${pageNumberText(s * 2)}–${pageNumberText(s * 2 + 1)}`);
const pageLabel = (i) => (i < 2 ? pageNumberText(i) : `page ${pageNumberText(i)}`);

// ---------------------------------------------------------------------------
// Presence

let presenceTimer = null;
const presence = { cursor: null, away: false };

// away: this tab is hidden, or nothing happened in it for a minute
const AWAY_AFTER = 60_000;
let lastInput = Date.now();
function checkAway() {
  const away = document.visibilityState === 'hidden' || Date.now() - lastInput > AWAY_AFTER;
  if (away === presence.away) return;
  presence.away = away;
  sendPresence(true);
  renderOnline();
}
for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) {
  addEventListener(ev, () => {
    lastInput = Date.now();
    if (presence.away && document.visibilityState === 'visible') checkAway();
  }, { passive: true, capture: true });
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') lastInput = Date.now();
  checkAway();
});
setInterval(checkAway, 5000);
// at once, not on the next tick: used when a drag starts, so the server knows before the first change arrives
function sendPresenceNow() {
  clearTimeout(presenceTimer);
  presenceTimer = null;
  sendRaw(presencePayload());
}
function presencePayload() {
  const p = { name: S.me.name, color: S.me.color, page: S.pageId, cursor: presence.cursor, sel: S.sel, editing: S.editing?.id || null, away: presence.away, drag: !!S.drag?.moved };
  emit(reg, 'presence', p);
  return { t: 'presence', p };
}
function sendPresence(full) {
  if (presenceTimer && !full) return;
  presenceTimer = setTimeout(() => {
    presenceTimer = null;
    sendRaw(presencePayload());
  }, full ? 0 : 50);
}

function lockedBy(id) {
  for (const p of S.peers.values()) if (p.editing === id) return p;
  return null;
}

// ---------------------------------------------------------------------------
// Selection, pages, editing

function select(id) {
  if (S.sel === id) return;
  if (S.editing && S.editing.id !== id) endEdit();
  if (S.sel) flush(S.sel);
  S.sel = id;
  sendPresence();
  schedule('overlay', 'inspector!');
  emit(reg, 'select', api.selection());
}

/** Makes a page the current one (the one selection, keyboard and drops act on). Scrolls to it unless told not to. */
function goToPage(id, { scroll = true } = {}) {
  if (!findPage(S.zine, id)) return;
  if (S.pageId !== id) {
    select(null);
    S.pageId = id;
    sessionStorage.setItem('page', id);
    sendPresence();
    emit(reg, 'page', api.currentPage());
  }
  schedule('overlay', 'inspector!', 'pagelist');
  if (scroll) requestAnimationFrame(() => slots.get(id)?.slot.scrollIntoView({ block: 'center', behavior: 'smooth' }));
}

function startEdit(id) {
  const { el } = locate(id);
  const def = reg.types.get(el.type);
  if (!def?.edit) return;
  const who = lockedBy(id);
  if (who) return toast(`${who.name} is editing this`);
  if (S.coverLocked && coverIds(S.zine).includes(locate(id).page.id) && !company()) return coverToast();
  if (S.editing) endEdit();
  const { page } = locate(id);
  if (page.id !== S.pageId) goToPage(page.id, { scroll: false });
  select(id);
  const node = pageNode(page.id)?._cache?.get(id)?.inner;
  if (!node) return;
  S.editing = { id };
  node.closest('.el').classList.add('editing');
  const ctx = {
    mode: 'editor',
    api,
    editing: true,
    commit: (props) => findElement(S.zine, id) && update(id, { props }, { throttle: true }),
    done: () => endEdit(),
  };
  S.editing.cleanup = def.edit(node, findElement(S.zine, id).el, ctx);
  sendPresence();
  schedule('overlay');
}

function endEdit() {
  const ed = S.editing;
  if (!ed) return;
  S.editing = null;
  try { ed.cleanup?.(); } catch (e) { console.error(e); }
  flush(ed.id);
  const host = pageNode(findElement(S.zine, ed.id)?.page.id);
  host?._cache?.get(ed.id)?.node.classList.remove('editing');
  if (host) invalidate(host, ed.id);
  sendPresence();
  schedule('page', 'overlay');
  maybeReload();
}

// ---------------------------------------------------------------------------
// Rendering, batched per animation frame

const dirty = new Set();
let frame = 0;
function schedule(...parts) {
  for (const p of parts) dirty.add(p);
  if (!frame) frame = requestAnimationFrame(render);
}
function fullRender() {
  schedule('page', 'overlay', 'inspector!', 'thumbs', 'pagelist', 'peers', 'toolbar');
}

function render() {
  frame = 0;
  const d = new Set(dirty);
  dirty.clear();
  if (!api.currentPage()) return;
  if (d.has('peers') || d.has('pagelist')) renderPeers();
  // under the magazine only the pages are kept up to date (it draws its paper from them); the rest waits
  // for it to close (fullRender), as hidden work still costs (cursors move ~30 times a second per person)
  if (mag?.magOpen()) {
    if (d.has('pagelist')) buildDoc();
    if (d.has('page') || d.has('pagelist')) renderPages();
    return;
  }
  if (d.has('toolbar')) buildToolbar();
  if (d.has('pagelist')) buildDoc();
  if (d.has('page')) renderPages();
  if (d.has('page') || d.has('overlay')) renderOverlay();
  if (d.has('inspector!')) buildInspector();
  else if (d.has('inspector')) syncInspector();
  if (d.has('thumbs') || d.has('peers') || d.has('pagelist')) markDoc();
}

// --- the document: every spread stacked in one scrolling column, every page live and editable.
// Each page has its own slot: the page itself, snapping guides and an overlay for selections and cursors.

const slots = new Map(); // pageId -> { slot, page, guides, overlay, num }
const pageNode = (id = S.pageId) => slots.get(id)?.page;

function makeSlot(id) {
  const page = h('div.page');
  const guides = h('div.guides');
  const overlay = h('div.overlay');
  const num = h('span.pnum');
  // the overlay (selections, cursors, name tags) has its own sheet, stacked above every page's, so what reaches
  // past a page's edge (a name tag over the middle of the spread) is never covered by the next page
  const slot = h('div.slot', h('div.paper-clip', h('div.sheet', page, guides)), h('div.sheet.over', overlay), num);
  slot.dataset.page = id;
  return { slot, page, guides, overlay, num };
}

function resetDoc() {
  slots.clear();
  $('#doc').dataset.ids = '';
  $('#doc').replaceChildren();
}

function buildDoc() {
  const doc = $('#doc');
  const ids = S.zine.pages.map((p) => p.id).join();
  if (doc.dataset.ids === ids) return;
  doc.dataset.ids = ids;
  const old = new Map(slots);
  slots.clear();
  const n = spreadCount();
  const spreads = [];
  for (let s = 0; s < n; s++) {
    const pages = spreadPages(s).map((p) => {
      const rec = old.get(p.id) || makeSlot(p.id);
      slots.set(p.id, rec);
      return rec.slot;
    });
    spreads.push(
      h('section', { className: s === 0 ? 'spread cover' : 'spread', 'data-spread': s },
        h('div.spread-head',
          h('span.num', s === 0 ? null : h('span.page-prefix', 'pages '), spreadLabel(s)),
          h('span.who'),
          h('span.spacer'),
          h('span.spread-actions',
            s > 1 ? h('button.round', { title: 'Move this spread up', 'aria-label': 'Move this spread up', onclick: () => moveSpread(s, s - 1) }, '↑') : null,
            s > 0 && s < n - 1 ? h('button.round', { title: 'Move this spread down', 'aria-label': 'Move this spread down', onclick: () => moveSpread(s, s + 1) }, '↓') : null,
            h('button', { title: 'Duplicate this spread', onclick: () => duplicateSpread(s) }, 'duplicate'),
            s > 0 ? h('button.danger', { title: 'Delete this spread', onclick: () => deleteSpread(s) }, 'delete') : null,
          ),
        ),
        h('div.spread-pages', pages),
      ),
    );
  }
  spreads.push(h('button', { id: 'add-spread', onclick: () => addSpread(spreadCount() - 1) }, '+ Spread'));
  doc.replaceChildren(...spreads);
}

/** Current page, page numbers, and who is on which spread. */
function markDoc() {
  S.zine.pages.forEach((p, i) => {
    const rec = slots.get(p.id);
    if (!rec) return;
    rec.slot.classList.toggle('current', p.id === S.pageId);
    rec.num.textContent = pageNumberText(i);
  });
  for (const sec of $('#doc').querySelectorAll('.spread')) {
    const ids = spreadPages(Number(sec.dataset.spread)).map((p) => p.id);
    const here = [...S.peers.values()].filter((x) => ids.includes(x.page));
    sec.querySelector('.who').replaceChildren(...here.map((x) => h('span.chip', x.name || 'anon')));
  }
}

function renderPages() {
  for (const p of S.zine.pages) {
    const node = pageNode(p.id);
    if (node) renderPage(node, p, reg, { mode: 'editor', api, editingId: p.id === S.pageId ? S.editing?.id : null });
  }
  renderColophon();
}
// the back of the cover (page 2): the time now and the number the next print gets, ticking each second
function renderColophon() {
  if (!S.zine) return;
  const names = contributors(S.zine);
  S.zine.pages.forEach((p, i) => {
    const node = pageNode(p.id);
    if (!node) return;
    placeColophon(node, i === 1 ? { t: Math.floor(Date.now() / 1000), no: S.nextPrint, build: S.build } : null);
    placeContributors(node, i === 1 ? names : null); // the back of the cover: everyone who placed something
    placeFolio(node, i, S.zine.pages.length);
  });
}
setInterval(renderColophon, 1000);

// --- overlay: my selection with handles, other people's selections and cursors

const HANDLES = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };

function boxStyle(node, el) {
  Object.assign(node.style, {
    left: `${el.x}mm`, top: `${el.y}mm`, width: `${el.w}mm`, height: `${el.h}mm`,
    transform: el.rot ? `rotate(${el.rot}deg)` : '',
  });
}

function renderOverlay() {
  for (const page of S.zine.pages) {
    const rec = slots.get(page.id);
    if (!rec) continue;
    const ov = rec.overlay;
    ov.replaceChildren();
    // others: what they have selected (and are typing in), and their cursors
    for (const [id, p] of S.peers) {
      const el = p.page === page.id && p.sel && page.elements.find((e) => e.id === p.sel);
      if (el) {
        const box = h('div.remote-sel', h('span.tag', `${p.name}${p.editing === el.id ? ' ✎' : ''}`));
        boxStyle(box, el);
        ov.append(box);
      }
    }
    emit(reg, 'overlay', ov, page, S.peers);
    // mine
    const el = page.id === S.pageId && S.sel && page.elements.find((e) => e.id === S.sel);
    if (el) {
      const box = h('div.sel-box');
      if (S.editing?.id === el.id) box.classList.add('editing');
      else {
        for (const [k] of Object.entries(HANDLES)) box.append(h('div.handle', { 'data-h': k }));
        box.append(h('div.rot-handle', { 'data-h': 'rot' }));
      }
      boxStyle(box, el);
      ov.append(box);
    }
    for (const node of rec.page.querySelectorAll('.el')) node.classList.toggle('locked', !!lockedBy(node.dataset.id));
  }
}

/** Adds a spread (two pages) after spread `s`. `elements` optionally fills both pages. */
function addSpread(s, elements = [[], []]) {
  const pair = spreadPages(s);
  let after = pair[pair.length - 1].id;
  const ids = [uid(), uid()];
  ids.forEach((id, j) => {
    submit({ t: 'page.add', id, after, elements: elements[j] || [] });
    after = id;
  });
  goToPage(ids[0]);
}

function duplicateSpread(s) {
  const pair = spreadPages(s);
  addSpread(s, pair.map((p) => p.elements.map((e) => ({ ...structuredClone(e), id: uid() }))));
}

function deleteSpread(s) {
  if (s === 0) return toast('The first spread is the cover');
  if (spreadCount() <= 1) return toast('Needs at least the cover');
  const pair = spreadPages(s);
  const ids = pair.map((p) => p.id);
  const n = pair.reduce((a, p) => a + p.elements.length, 0);
  const busy = [...S.peers.values()].filter((x) => ids.includes(x.page)).map((x) => x.name);
  const msg = `Delete pages ${spreadLabel(s)}${n ? ` and their ${n} element(s)` : ''}?${busy.length ? `\n${busy.join(', ')} ${busy.length > 1 ? 'are' : 'is'} on it right now!` : ''}`;
  if (!confirm(msg.toLowerCase())) return;
  if (ids.includes(S.pageId)) goToPage(spreadPages(s - 1)[0].id, { scroll: false });
  for (const id of ids) submit({ t: 'page.remove', id });
}

/** Moves spread `from` so that it becomes spread `to` (page.move works one page at a time). */
function moveSpread(from, to) {
  const [a, b] = spreadPages(from);
  const moves = [[a, to * 2], [b, to * 2 + 1]].filter(([p]) => p);
  if (from < to) moves.reverse();
  for (const [p, index] of moves) submit({ t: 'page.move', id: p.id, index: Math.min(index, S.zine.pages.length - 1) });
}

// Only measure the toolbar when the count changes.
let peersShown = null;
function renderPeers() {
  renderOnline();
  const now = $('#presence')?.textContent;
  if (now !== peersShown) { peersShown = now; sizeBar(); }
}

// --- toolbar

function buildToolbar() {
  const bar = $('#tools');
  bar.replaceChildren();
  for (const def of reg.types.values()) {
    if (!def.toolbar) continue;
    bar.append(h('button.ghost', { title: `Add ${def.label}`, onclick: () => (def.add ? def.add(api) : addElement(def.type)) }, def.icon ? h('span.icon', def.icon) : null, def.label));
  }
  for (const tool of reg.tools) {
    bar.append(h('button.ghost', { title: tool.title || tool.label, onclick: () => tool.run(api) }, tool.icon ? h('span.icon', tool.icon) : null, tool.label));
  }
  sizeBar();
}

// --- inspector

let inspectorSync = [];

// an old colour shown as what prints: black for dark colours, white (paper) for light ones
function bw(v, nullable) {
  if (!v || v === 'transparent') return nullable ? 'transparent' : '#000000';
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(v);
  if (!m) return '#000000';
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#ffffff' : '#000000';
}

function field(f, getValue, setValue) {
  const id = `f-${uid()}`;
  let input;
  const val = () => getValue() ?? f.default ?? '';
  switch (f.type) {
    case 'textarea':
      input = h('textarea', { id, rows: f.rows || 4 });
      break;
    case 'select':
    case 'font': {
      const opts = f.type === 'font' ? api.fonts().map((x) => [x.name, x.name]) : f.options.map((o) => (Array.isArray(o) ? o : [o, o]));
      input = h('select', { id }, opts.map(([v, l]) => h('option', { value: v }, l)));
      break;
    }
    case 'checkbox':
      input = h('input', { id, type: 'checkbox' });
      break;
    case 'color':
      // the printer only has black: a colour is black, white (paper) or, where allowed, none
      input = h('select', { id }, ...[['#000000', 'black'], ['#ffffff', 'white'], ...(f.nullable ? [['transparent', 'none']] : [])].map(([v, l]) => h('option', { value: v }, l)));
      break;
    case 'range':
    case 'number':
      input = h('input', { id, type: f.type, min: f.min, max: f.max, step: f.step ?? 'any' });
      break;
    default:
      input = h('input', { id, type: 'text', placeholder: f.placeholder || '' });
  }
  const read = () => {
    if (f.type === 'checkbox') return input.checked;
    if (f.type === 'number' || f.type === 'range') return input.value === '' ? undefined : Number(input.value);
    return input.value;
  };
  const write = () => {
    const v = val();
    if (f.type === 'checkbox') input.checked = !!v;
    else if (f.type === 'color') input.value = bw(v, f.nullable);
    else input.value = v;
    if (input.tagName === 'SELECT' && input.selectedIndex < 0) input.selectedIndex = 0; // unset → first option
    if (none) none.checked = v === 'transparent' || v === '' || v == null;
    if (out && document.activeElement !== out) out.value = fmt(v);
  };
  let none, out;
  // a slider's value, shown in a number field you can also type into
  const decimals = f.step && f.step < 1 ? String(f.step).split('.')[1]?.length || 1 : 0;
  const fmt = (v) => (v == null || Number.isNaN(Number(v)) ? '' : String(Number(Number(v).toFixed(decimals))));
  input.addEventListener('input', () => {
    const v = read();
    if (v === undefined || Number.isNaN(v)) return;
    if (none) none.checked = false;
    setValue(v, true);
    if (out) out.value = fmt(v);
  });
  input.addEventListener('change', () => {
    const v = read();
    if (v !== undefined && !Number.isNaN(v)) setValue(v, false);
  });
  const row = h('label.field', { for: id }, h('span.lbl', f.label || f.key), input);
  if (f.type === 'range') {
    // typing can go past the slider's end (bigger text than the slider offers), not below its start
    out = h('input.field-num', { type: 'number', step: f.step ?? 'any', min: f.min, 'aria-label': `${f.label || f.key} value` });
    const commit = (live) => {
      if (out.value === '') return;
      let v = Number(out.value);
      if (Number.isNaN(v)) return;
      if (f.min != null) v = Math.max(f.min, v);
      input.value = v;
      if (none) none.checked = false;
      setValue(v, live);
    };
    out.addEventListener('input', () => commit(true));
    out.addEventListener('change', () => { commit(false); out.value = fmt(read() ?? out.value); });
    out.addEventListener('keydown', (e) => { if (e.key === 'Enter') { commit(false); out.blur(); } });
    out.addEventListener('blur', () => (out.value = fmt(val())));
    row.append(out);
  }
  if (f.type === 'checkbox' || f.wide === false) row.classList.add('inline');
  if (f.type === 'textarea') row.classList.add('wide');
  write();
  inspectorSync.push(() => {
    if (document.activeElement !== input && document.activeElement !== out) write();
  });
  return row;
}

// The properties panel moves and docks like v0.cnrd.computer's side panel (user request 2026-12-13): docked on the right at full
// height by default, resized there by its left edge; dragged by its grip it floats anywhere and resizes on any edge; a
// double-click on the grip, or letting go at the window's right edge, docks it again. Kept in localStorage.
const PANEL_KEY = 'refactor.panel', PANEL_W = 280, PANEL_MIN_W = 220, PANEL_MIN_H = 160;
function setupPanel() {
  const panel = document.getElementById('panel'), grip = document.getElementById('panel-grip'), body = document.body;
  for (const side of ['w', 'e', 's', 'se']) { const d = document.createElement('div'); d.className = 'ph ph-' + side; d.dataset.side = side; panel.append(d); }
  let stored = null; try { stored = JSON.parse(localStorage.getItem(PANEL_KEY) || 'null'); } catch {}
  const p = { floating: false, w: PANEL_W, x: 0, y: 0, h: 0, ...stored };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function apply(save) {
    const W = innerWidth, H = innerHeight;
    p.w = clamp(Math.round(p.w), PANEL_MIN_W, Math.max(PANEL_MIN_W, W - 40));
    body.style.setProperty('--panel-w', p.w + 'px');
    if (p.floating) {
      p.h = clamp(Math.round(p.h || H - 160), PANEL_MIN_H, H - 20);
      // the grip always stays reachable on screen
      p.x = clamp(Math.round(p.x), 40 - p.w, W - 40); p.y = clamp(Math.round(p.y), 0, H - 30);
      // shown no taller than the window below it, so the bottom edge and corner stay grabbable
      const h = Math.max(PANEL_MIN_H, Math.min(p.h, H - p.y - 10));
      for (const [k, v] of [['--px', p.x], ['--py', p.y], ['--pw', p.w], ['--ph', h]]) panel.style.setProperty(k, v + 'px');
    }
    panel.classList.toggle('floating', p.floating);
    if (save) try { localStorage.setItem(PANEL_KEY, JSON.stringify(p)); } catch {}
  }
  function track(e, onMove, onEnd) {
    e.preventDefault(); e.stopPropagation();
    try { e.target.setPointerCapture(e.pointerId); } catch {}
    body.classList.add('panel-busy');
    const t = e.target;
    const move = (m) => onMove(m.clientX - e.clientX, m.clientY - e.clientY, m);
    const up = (u) => { t.removeEventListener('pointermove', move); t.removeEventListener('pointerup', up); t.removeEventListener('pointercancel', up); body.classList.remove('panel-busy'); onEnd?.(u); apply(true); };
    t.addEventListener('pointermove', move); t.addEventListener('pointerup', up); t.addEventListener('pointercancel', up);
  }
  const DOCK_ZONE = 24;
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const r = panel.getBoundingClientRect(), start = { ...p };
    let moved = false;
    panel.classList.add('moving');
    track(e, (dx, dy, m) => {
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true;
      body.classList.toggle('dock-hint', m.clientX >= innerWidth - DOCK_ZONE);
      // undocking keeps the panel where it was, a little lower so the drag shows
      if (!start.floating) Object.assign(start, { floating: true, x: r.left, y: r.top + 12, h: Math.min(r.height - 24, 640) });
      Object.assign(p, start, { x: start.x + dx, y: start.y + dy }); apply(false);
    }, (u) => {
      panel.classList.remove('moving'); body.classList.remove('dock-hint');
      if (moved && u.clientX >= innerWidth - DOCK_ZONE) p.floating = false;
    });
  });
  grip.addEventListener('dblclick', () => { p.floating = false; apply(true); });
  panel.addEventListener('pointerdown', (e) => {
    const side = e.target.dataset?.side;
    if (!side || !e.target.classList.contains('ph') || e.button !== 0) return;
    const start = { ...p }, r = panel.getBoundingClientRect();
    if (!start.floating) start.x = r.left;
    panel.classList.add('sizing-' + side);
    track(e, (dx, dy) => {
      if (side === 'w') { const w = clamp(start.w - dx, PANEL_MIN_W, innerWidth - 40); p.w = w; if (p.floating) p.x = start.x + start.w - w; }
      if (side === 'e' || side === 'se') p.w = start.w + dx;
      if (side === 's' || side === 'se') p.h = Math.max(PANEL_MIN_H, Math.min(start.h, innerHeight - start.y - 10) + dy);
      apply(false);
    }, () => panel.classList.remove('sizing-' + side));
  });
  // double-clicking the left edge goes back to the default width
  panel.addEventListener('dblclick', (e) => { if (e.target.classList?.contains('ph-w')) { p.w = PANEL_W; apply(true); } });
  addEventListener('resize', () => apply(false));
  apply(false);
}

// the stats at the top of the object panel: who placed it and when, the last change, where it sits
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = (t) => new Date(t).toDateString() === new Date().toDateString() ? clock(t) : `${new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' })} ${clock(t)}`;
function ago(t) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
function elementStats(el) {
  const box = h('dl.stats');
  const fill = () => {
    const cur = findElement(S.zine, el.id);
    if (!cur) return;
    const e = cur.el;
    const rows = [
      ['placed', e.at ? `${ago(e.at)} · ${day(e.at)}` : 'not recorded'],
      ['changed', e.mt ? `${ago(e.mt)}${e.mby ? ` by ${e.mby}` : ''}` : 'not since'],
      ['size', `${round(e.w, 0.5)} × ${round(e.h, 0.5)} mm`],
      ['id', e.id],
    ];
    box.replaceChildren(...rows.flatMap(([k, v]) => [h('dt', k), h('dd', v)]));
  };
  fill();
  inspectorSync.push(fill);
  return box;
}
// the "… ago" times move on by themselves
setInterval(() => { if (S.sel) for (const f of inspectorSync) if (f.name === 'fill') f(); }, 1000);

function buildInspector() {
  const box = $('#inspector');
  inspectorSync = [];
  box.replaceChildren();
  const el = api.selection();
  const page = api.currentPage();
  document.body.classList.toggle('has-sel', !!el);
  if (!el) {
    const i = S.zine.pages.indexOf(page);
    box.append(
      h('h3', i < 2 ? `Cover · ${pageNumberText(i)}` : `Page ${pageNumberText(i)} of ${String(S.zine.pages.length - 2).padStart(3, '0')}`),
      h('p.note', `${PAGE.name} · ${PAGE.w}×${PAGE.h} mm · ${page.elements.length} element${page.elements.length === 1 ? '' : 's'}`),
      h('div.help',
        h('p', 'Add text or images from the toolbar, or drop/paste images straight onto the page.'),
        h('p', 'Pages come in spreads of two, and the first spread is the cover. Click the other page of the spread to edit it.'),
        h('p', h('kbd', 'double-click'), ' edit · ', h('kbd', 'shift'), ' keep ratio / snap angle · ', h('kbd', 'alt'), ' no snapping'),
        h('p', h('kbd', '⌫'), ' delete · ', h('kbd', '⌘D'), ' duplicate · ', h('kbd', '[ ]'), ' back/front · ', h('kbd', 'arrows'), ' nudge'),
        h('p', h('kbd', '⌘C ⌘V'), ' copy elements between pages (and between users!)'),
        h('p', h('kbd', 's'), ' snapping · ', h('kbd', 'w'), ' margin guide on/off'),
      ),
    );
    emit(reg, 'inspector', box, null);
    return;
  }
  const def = reg.types.get(el.type);
  const cur = () => findElement(S.zine, el.id)?.el;
  box.append(h('h3', def?.label || el.type, el.by ? h('span.by', ` by ${el.by}`) : null), elementStats(el), h('div.rule'));

  // geometry
  const geo = h('div.geo');
  for (const [key, label] of [['x', 'x'], ['y', 'y'], ['w', 'w'], ['h', 'h'], ['rot', '↻']]) {
    geo.append(field({ key, label, type: 'number', step: key === 'rot' ? 1 : 0.5, wide: false }, () => round(cur()?.[key] ?? 0), (v, live) => update(el.id, { [key]: v }, { throttle: live })));
  }
  box.append(geo);

  // plugin fields
  if (def) {
    const conditional = (def.fields || []).some((f) => f.when);
    for (const f of def.fields || []) {
      if (f.when && !f.when(cur())) continue;
      box.append(
        field(f, () => cur()?.props[f.key], (v, live) => {
          update(el.id, { props: { [f.key]: v } }, { throttle: live });
          if (!live && conditional) schedule('inspector!'); // show/hide fields that depend on this one
        }),
      );
    }
    if (def.inspector) {
      const custom = h('div.custom');
      box.append(custom);
      try {
        def.inspector(custom, cur(), { api, update: (patch, opts) => update(el.id, patch, opts) });
      } catch (e) {
        console.error(e);
      }
    }
  }

  // actions
  const others = S.zine.pages.filter((p) => p.id !== S.pageId);
  box.append(
    h('div.actions',
      def?.edit ? h('button.ghost', { onclick: () => startEdit(el.id) }, '✎ Edit') : null,
      h('button.ghost', { onclick: () => duplicate(el.id) }, '⧉ Duplicate'),
      h('button.ghost', { onclick: () => reorder(el.id, 1) }, '↑ Front'),
      h('button.ghost', { onclick: () => reorder(el.id, -1) }, '↓ Back'),
      others.length
        ? h('select', {
            onchange: (e) => {
              const to = e.target.value;
              if (!to) return;
              submit({ t: 'el.transfer', page: S.pageId, to, id: el.id });
              goToPage(to);
              select(el.id);
            },
          }, h('option', { value: '' }, '→ Move to page…'), S.zine.pages.map((p, i) => (p.id === S.pageId ? null : h('option', { value: p.id }, pageLabel(i)))))
        : null,
      h('button.ghost.danger', { onclick: () => removeElement(el.id) }, '✕ Delete'),
    ),
  );
  emit(reg, 'inspector', box, el);
}

function syncInspector() {
  if (S.sel && !api.selection()) return buildInspector();
  for (const fn of inspectorSync) fn();
}

function reorder(id, dir) {
  const { page } = locate(id);
  const zs = page.elements.map((e) => e.z || 0);
  update(id, { z: dir > 0 ? Math.max(...zs) + 1 : Math.min(...zs) - 1 });
}

// ---------------------------------------------------------------------------
// Pointer interaction: select, move, resize, rotate, snapping

function toMm(e, node = pageNode()) {
  const r = node.getBoundingClientRect();
  return { x: ((e.clientX - r.left) * PAGE.w) / r.width, y: ((e.clientY - r.top) * PAGE.h) / r.height };
}

let lastTap = { id: null, t: 0 };

function onPointerDown(e) {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  if (e.target.closest('button, .spread-head')) return;
  const slot = e.target.closest('.slot');
  const handle = e.target.closest('[data-h]');
  const elNode = e.target.closest('.page .el');
  if (S.editing && elNode?.dataset.id === S.editing.id) return; // let the editor have it
  if (!slot) {
    // the space between pages
    if (S.editing) endEdit();
    select(null);
    return;
  }
  if (slot.dataset.page !== S.pageId) {
    // another page: it becomes the current one, then the click carries on as usual
    if (S.editing) endEdit();
    goToPage(slot.dataset.page, { scroll: false });
  }
  const at = toMm(e);

  if (handle && S.sel) {
    const el = api.selection();
    e.preventDefault();
    S.drag = { kind: handle.dataset.h === 'rot' ? 'rotate' : 'resize', h: HANDLES[handle.dataset.h], id: el.id, start: at, orig: { ...el }, moved: false, from: { page: S.pageId, el: { ...el } } };
    $('#stage').setPointerCapture(e.pointerId);
    return;
  }
  if (!elNode) {
    if (S.editing) endEdit();
    select(null);
    return;
  }
  const id = elNode.dataset.id;
  const who = lockedBy(id);
  if (who) return toast(`${who.name} is editing this`);
  e.preventDefault();
  if (lastTap.id === id && Date.now() - lastTap.t < 350) {
    lastTap = { id: null, t: 0 };
    return startEdit(id);
  }
  lastTap = { id, t: Date.now() };
  if (S.editing) endEdit();
  select(id);
  S.drag = { kind: 'move', id, start: at, orig: { ...api.selection() }, moved: false, from: { page: S.pageId, el: { ...api.selection() } } };
  $('#stage').setPointerCapture(e.pointerId);
}

function onPointerMove(e) {
  // my cursor for the others: on the page under the pointer (the current one while dragging)
  const over = S.drag ? null : document.elementFromPoint(e.clientX, e.clientY)?.closest('.slot');
  const cursorPage = over ? over.dataset.page : S.pageId;
  const c = toMm(e, pageNode(cursorPage));
  presence.cursor = over || S.drag ? { x: round(c.x, 0.5), y: round(c.y, 0.5), page: cursorPage } : null;
  const at = cursorPage === S.pageId ? c : toMm(e);
  sendPresence();
  const d = S.drag;
  if (!d) return;
  const el = findElement(S.zine, d.id)?.el;
  if (!el) return (S.drag = null);
  const dx = at.x - d.start.x;
  const dy = at.y - d.start.y;
  if (!d.moved && Math.hypot(dx, dy) * S.scale * PX_PER_MM < 3) return;
  if (!d.moved) slots.get(S.pageId)?.slot.classList.add('dragging');
  if (!d.moved) { d.moved = true; sendPresenceNow(); }
  d.moved = true;
  const o = d.orig;
  const def = reg.types.get(el.type);
  let patch;
  if (d.kind === 'move') {
    if (crossPage(e, d)) return;
    let x = o.x + dx;
    let y = o.y + dy;
    const guides = [];
    if (settings.snap && !e.altKey && !(o.rot % 360)) [x, y] = snap(x, y, o, guides);
    showGuides(guides);
    patch = { x: round(x), y: round(y) };
  } else if (d.kind === 'resize') {
    const [sx, sy] = d.h;
    const t = (o.rot * Math.PI) / 180;
    const cos = Math.cos(t), sin = Math.sin(t);
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    let w = Math.max(2, o.w + sx * lx);
    let hh = Math.max(2, o.h + sy * ly);
    const keepRatio = !!(sx && sy && !!def?.keepAspect !== e.shiftKey);
    if (keepRatio) {
      const ratio = o.w / o.h;
      if (w / o.w > hh / o.h) hh = w / ratio;
      else w = hh * ratio;
    }
    const guides = [];
    if (settings.snap && !e.altKey && !(o.rot % 360)) [w, hh] = snapResize(o, d.h, w, hh, keepRatio, guides);
    showGuides(guides);
    const cxL = (sx * (w - o.w)) / 2;
    const cyL = (sy * (hh - o.h)) / 2;
    const cx = o.x + o.w / 2 + cxL * cos - cyL * sin;
    const cy = o.y + o.h / 2 + cxL * sin + cyL * cos;
    patch = { x: round(cx - w / 2), y: round(cy - hh / 2), w: round(w), h: round(hh) };
  } else {
    const cx = o.x + o.w / 2;
    const cy = o.y + o.h / 2;
    let a = (Math.atan2(at.y - cy, at.x - cx) * 180) / Math.PI + 90;
    if (e.shiftKey) a = Math.round(a / 15) * 15;
    else {
      const near = Math.round(a / 90) * 90;
      if (Math.abs(a - near) < 4) a = near;
    }
    a = ((((a + 180) % 360) + 360) % 360) - 180;
    patch = { rot: Math.round(a * 10) / 10 };
  }
  update(d.id, patch, { throttle: true });
}

/** While moving an element: if the pointer is over another page, the element moves to that page
 *  (same spot on screen), and the drag carries on there. Returns true if it moved. */
function crossPage(e, d) {
  let target = null;
  for (const [id, rec] of slots) {
    if (id === S.pageId) continue;
    const r = rec.page.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom) { target = id; break; }
  }
  if (!target) return false;
  const from = slots.get(S.pageId).page.getBoundingClientRect();
  const to = slots.get(target).page.getBoundingClientRect();
  const pxPerMm = to.width / PAGE.w;
  const ox = (from.left - to.left) / pxPerMm, oy = (from.top - to.top) / pxPerMm;
  flush(d.id);
  const el = findElement(S.zine, d.id).el;
  const z = Math.max(0, ...findPage(S.zine, target).elements.map((x) => x.z || 0)) + 1;
  submit({ t: 'el.transfer', page: S.pageId, to: target, id: d.id });
  update(d.id, { x: round(el.x + ox), y: round(el.y + oy), z });
  // carry on dragging on the new page, in its coordinates
  d.orig = { ...d.orig, x: d.orig.x + ox, y: d.orig.y + oy };
  d.start = { x: d.start.x + ox, y: d.start.y + oy };
  showGuides([]); // clear the old page's snap lines
  slots.get(S.pageId)?.slot.classList.remove('dragging');
  S.pageId = target;
  sessionStorage.setItem('page', target);
  slots.get(target).slot.classList.add('dragging');
  sendPresence();
  emit(reg, 'page', api.currentPage());
  schedule('overlay', 'inspector!', 'pagelist');
  return true;
}

function onPointerUp() {
  const d = S.drag;
  if (!d) return;
  flush(d.id); // while S.drag is still set, so the last bit of the drag is part of its undo step
  // the cover takes two: a drag that started or ended on it stays only when someone else is dragging there too
  const cover = coverIds(S.zine);
  const now = d.moved && findElement(S.zine, d.id);
  if (S.coverLocked && now && (cover.includes(d.from.page) || cover.includes(now.page.id)) && !company({ dragging: true })) putBack(d, now.page.id);
  slots.get(S.pageId)?.slot.classList.remove('dragging');
  S.drag = null;
  sendPresenceNow();
  showGuides([]);
  maybeReload();
}

// a drag on the cover alone: the element goes back where it was before the drag
function putBack(d, at) {
  const o = d.from.el;
  S.coverRevert = true;
  try {
    if (at !== d.from.page && findPage(S.zine, d.from.page)) {
      submit({ t: 'el.transfer', page: at, to: d.from.page, id: d.id });
      slots.get(S.pageId)?.slot.classList.remove('dragging');
      S.pageId = d.from.page;
      sessionStorage.setItem('page', S.pageId);
      emit(reg, 'page', api.currentPage());
    }
    update(d.id, { x: o.x, y: o.y, w: o.w, h: o.h, rot: o.rot, z: o.z });
    flush(d.id);
  } finally { S.coverRevert = false; }
  schedule('page', 'overlay', 'inspector!', 'pagelist');
  coverToast();
}

// what things snap to: page edges, margins, the centre lines, and the edges and centres of other (unrotated) elements
function snapTargets(o) {
  const xs = [0, PAGE.margin, PAGE.w / 2, PAGE.w - PAGE.margin, PAGE.w];
  const ys = [0, PAGE.margin, PAGE.h / 2, PAGE.h - PAGE.margin, PAGE.h];
  for (const e of api.currentPage().elements) {
    if (e.id === o.id || e.rot % 360) continue;
    xs.push(e.x, e.x + e.w / 2, e.x + e.w);
    ys.push(e.y, e.y + e.h / 2, e.y + e.h);
  }
  return { xs, ys, thr: 6 / (S.scale * PX_PER_MM) };
}

/** While resizing: the dragged edges snap like a moved element does. Returns [w, h]. */
function snapResize(o, [sx, sy], w, hh, keepRatio, guides) {
  const { xs, ys, thr } = snapTargets(o);
  const near = (v, ts) => {
    let best = null, d = thr;
    for (const t of ts) if (Math.abs(v - t) < d) { d = Math.abs(v - t); best = t; }
    return best == null ? null : { t: best, d };
  };
  // the edge that moves: right/bottom grow from x/y, left/top from the far edge
  const gx = sx ? near(sx > 0 ? o.x + w : o.x + o.w - w, xs) : null;
  const gy = sy ? near(sy > 0 ? o.y + hh : o.y + o.h - hh, ys) : null;
  const ratio = o.w / o.h;
  if (gx && (!keepRatio || !gy || gx.d <= gy.d)) {
    w = sx > 0 ? gx.t - o.x : o.x + o.w - gx.t;
    guides.push({ x: gx.t });
    if (keepRatio) hh = w / ratio;
  }
  if (gy && (!keepRatio || !gx || gy.d < gx.d)) {
    hh = sy > 0 ? gy.t - o.y : o.y + o.h - gy.t;
    guides.push({ y: gy.t });
    if (keepRatio) w = hh * ratio;
  }
  return [Math.max(2, w), Math.max(2, hh)];
}

function snap(x, y, o, guides) {
  const { xs, ys, thr } = snapTargets(o);
  const best = (pos, size, targets) => {
    let bestD = thr, out = null;
    for (const off of [0, size / 2, size]) {
      for (const t of targets) {
        const dd = Math.abs(pos + off - t);
        if (dd < bestD) { bestD = dd; out = { v: t - off, line: t }; }
      }
    }
    return out;
  };
  const bx = best(x, o.w, xs);
  const by = best(y, o.h, ys);
  if (bx) { x = bx.v; guides.push({ x: bx.line }); }
  if (by) { y = by.v; guides.push({ y: by.line }); }
  return [x, y];
}

function showGuides(guides) {
  slots.get(S.pageId)?.guides.replaceChildren(
    ...guides.map((g) => h('div', { className: g.x !== undefined ? 'guide v' : 'guide hz', style: g.x !== undefined ? { left: `${g.x}mm` } : { top: `${g.y}mm` } })),
  );
}

// ---------------------------------------------------------------------------
// Keyboard, clipboard, drag & drop

function typingInField(e) {
  const t = e.target;
  if (t.tagName === 'INPUT' && (t.type === 'checkbox' || t.type === 'radio')) return false; // a ticked box keeps focus
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName);
}

// --- magazine mode: the finished, stapled zine in 3D to flip through (public/mag.js, loaded on first use)
let mag = null;
let magLoading = false;

function visiblePageId() {
  const stage = $('#stage').getBoundingClientRect();
  const center = stage.top + stage.height / 2;
  let page = S.pageId, nearest = Infinity;
  for (const [id, { slot }] of slots) {
    const rect = slot.getBoundingClientRect();
    if (rect.right <= stage.left || rect.left >= stage.right) continue;
    const distance = Math.abs(rect.top + rect.height / 2 - center);
    if (distance < nearest || (distance === nearest && id === S.pageId)) {
      nearest = distance;
      page = id;
    }
  }
  return page;
}

async function toggleMag() {
  if (!mag) {
    if (magLoading) return;
    magLoading = true;
    try { mag = await import('./mag.js'); }
    catch (e) { return toast(`Couldn't load preview: ${e.message}`); }
    finally { magLoading = false; }
  }
  if (mag.magOpen()) return mag.closeMag();
  if (panelOpen()) closePanel(); // it can open again over the magazine (its button stays)
  if (S.editing) endEdit();
  select(null);
  document.body.classList.remove('has-sel'); // Preview skips the scheduled inspector render.
  $('#mag-btn').setAttribute('aria-pressed', 'true');
  // its button doesn't keep the focus (and its ring) the whole time the booklet is open: the arrow keys turn pages
  if (document.activeElement === $('#mag-btn')) document.activeElement.blur();
  // content-visibility: hidden collapses the stage's scroll range during preview.
  const stage = $('#stage');
  const { scrollLeft, scrollTop } = stage;
  mag.openMag({
    pageId: visiblePageId(),
    pxPerMm: S.scale * PX_PER_MM, // the editor's zoom: true size at 1:1
    live: { // the paper and the others' cursors, live
      node: (i) => pageNode(S.zine.pages[i]?.id),
      ids: () => S.zine.pages.map((p) => p.id),
      size: () => ({ w: PAGE.w, h: PAGE.h }), // mm
      overlay: (layer, project) => emit(reg, 'magOverlay', layer, project, S.peers),
    },
    onClose: () => {
      $('#mag-btn').setAttribute('aria-pressed', 'false');
      fullRender();
      stage.scrollTo({ left: scrollLeft, top: scrollTop, behavior: 'instant' });
    },
  });
}

function onKey(e) {
  if (typingInField(e)) {
    if (e.key === 'Escape' && S.editing) {
      endEdit();
      e.target.blur?.();
    }
    return;
  }
  if (document.querySelector('dialog[open]')) return;
  const mod = e.metaKey || e.ctrlKey;
  // m: magazine mode on/off (while it's open, it has the keys)
  if ((e.key === 'm' || e.key === 'M') && !mod && !e.altKey) {
    toggleMag();
    return e.preventDefault();
  }
  if (mag?.magOpen()) return;
  if (!mod && !e.altKey) {
    emit(reg, 'shortcut', e);
    if (e.defaultPrevented) return;
  }
  if ((e.key === 'w' || e.key === 'W') && !mod && !e.altKey) {
    saveSetting('margins', !settings.margins);
    toast(settings.margins ? 'margin guide on' : 'margin guide off', 1200);
    return e.preventDefault();
  }
  if ((e.key === 's' || e.key === 'S') && !mod && !e.altKey) {
    saveSetting('snap', !settings.snap);
    toast(settings.snap ? 'snapping on' : 'snapping off', 1200);
    return e.preventDefault();
  }
  if (panelOpen()) return; // the panel handles its other keys
  const el = api.selection();
  if (mod && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) {
    e.preventDefault();
    return undo(e.key === 'y' || e.shiftKey);
  }
  if (e.key === 'PageDown' || e.key === 'PageUp') {
    const i = S.zine.pages.findIndex((p) => p.id === S.pageId) + (e.key === 'PageDown' ? 1 : -1);
    if (S.zine.pages[i]) goToPage(S.zine.pages[i].id);
    return e.preventDefault();
  }
  if (!el) return;
  const step = e.shiftKey ? 5 * settings.nudge : settings.nudge;
  const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  if (nudge) {
    update(el.id, { x: round(el.x + nudge[0]), y: round(el.y + nudge[1]) }, { throttle: true });
  } else if (e.key === 'Delete' || e.key === 'Backspace') removeElement(el.id);
  else if (e.key === 'Escape') select(null);
  else if (e.key === 'Enter') startEdit(el.id);
  else if (mod && e.key === 'd') duplicate(el.id);
  else if (e.key === ']') reorder(el.id, 1);
  else if (e.key === '[') reorder(el.id, -1);
  else return;
  e.preventDefault();
}

const CLIP_PREFIX = 'refactor-element:';

function onCopy(e) {
  if (typingInField(e) || S.editing || document.querySelector('dialog[open]')) return;
  const el = api.selection();
  if (!el) return;
  e.clipboardData.setData('text/plain', CLIP_PREFIX + JSON.stringify(el));
  e.preventDefault();
  toast('Copied element');
}

async function onPaste(e) {
  if (typingInField(e) || S.editing || document.querySelector('dialog[open]')) return;
  const text = e.clipboardData.getData('text/plain');
  e.preventDefault();
  if (text.startsWith(CLIP_PREFIX)) {
    try {
      const el = JSON.parse(text.slice(CLIP_PREFIX.length));
      if (!reg.types.has(el.type)) return toast(`Unknown element type ${el.type}`);
      const page = api.currentPage();
      const copy = { ...el, id: uid(), z: Math.max(0, ...page.elements.map((x) => x.z || 0)) + 1, by: S.me.name };
      if (page.elements.some((x) => x.x === el.x && x.y === el.y)) { copy.x += 4; copy.y += 4; }
      if (submit({ t: 'el.add', page: page.id, el: copy }) !== false) select(copy.id);
    } catch {}
    return;
  }
  await runDropHandlers(e.clipboardData, null);
}

async function runDropHandlers(dt, at) {
  for (const fn of reg.dropHandlers) {
    try {
      if (await fn(dt, at)) return true;
    } catch (err) {
      console.error(err);
      toast(err.message);
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Uploads (images are downscaled in the browser so the little print box doesn't suffer)

const MAX_PX = 2400; // ~ 580 dpi across A6, plenty

async function upload(file) {
  let blob = file;
  let w = 0, hh = 0;
  if (file.type !== 'image/gif') {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    if (!bmp) throw new Error(`Can't read ${file.name || 'image'} (try JPEG or PNG)`);
    w = bmp.width;
    hh = bmp.height;
    const big = Math.max(w, hh) > MAX_PX || file.size > 4e6 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
    if (big) {
      const s = Math.min(1, MAX_PX / Math.max(w, hh));
      w = Math.round(w * s);
      hh = Math.round(hh * s);
      const c = h('canvas', { width: w, height: hh });
      c.getContext('2d').drawImage(bmp, 0, 0, w, hh);
      const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      blob = await new Promise((r) => c.toBlob(r, type, 0.9));
    }
    bmp.close();
  } else {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = URL.createObjectURL(file);
    });
    w = img.naturalWidth;
    hh = img.naturalHeight;
  }
  const res = await fetch('/api/upload', { method: 'POST', headers: { 'content-type': blob.type }, body: blob });
  if (!res.ok) throw new Error(`Upload failed: ${(await res.json().catch(() => ({}))).error || res.status}`);
  const { url } = await res.json();
  return { url, w, h: hh };
}

function pickFiles({ accept = '*/*', multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple, style: { display: 'none' } });
    input.addEventListener('change', () => {
      resolve([...input.files]);
      input.remove();
    });
    document.body.append(input);
    input.click();
  });
}

// ---------------------------------------------------------------------------
// Toasts, zoom, dialogs

function toast(msg, ms = 2600) {
  const t = h('div.toast', msg);
  $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}

const TOP_ROOM = 72; // px kept free above and below a spread at "fit"
const ZOOM_STEPS = [0.3, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6];

function centerPage() {
  const page = slots.get(S.pageId)?.slot;
  if (!page) return;
  const spread = page.parentElement;
  const target = spread.offsetWidth <= $('#stage').clientWidth ? spread : page;
  target.scrollIntoView({ block: 'center', inline: 'center' });
}

function layout() {
  const stage = $('#stage');
  const pw = PAGE.w * PX_PER_MM;
  const ph = PAGE.h * PX_PER_MM;
  // "fit" shows one whole spread (one page on phones) between the top bar and the bottom
  const cols = matchMedia('(max-width: 760px)').matches ? 1 : 2;
  const fit = Math.min((stage.clientWidth - 64) / (cols * pw), (stage.clientHeight - 2 * TOP_ROOM) / ph);
  S.scale = S.zoom === 'fit' ? Math.max(0.2, fit) : trueScale() * (S.zoom === 'true' ? 1 : S.zoom);
  for (const b of document.querySelectorAll('#zoom [data-zoom]')) b.classList.toggle('on', b.dataset.zoom === S.zoom);
  const doc = $('#doc');
  doc.style.setProperty('--s', S.scale);
  doc.style.setProperty('--inv', 1 / S.scale);
  // Keep the original panel width independent of the page format.
  document.documentElement.style.setProperty('--panel-content-width', `${148 * pxPerMm()}px`);
  if (mag?.magOpen()) mag.magScale(S.scale * PX_PER_MM); // the magazine at the editor's zoom
}

// ---------------------------------------------------------------------------
// Top bar: one pill, always on screen. At rest it shows the logo and is as wide as the logo. Hovering it
// (tapping it on touch screens) widens it to fit the tools and swaps the logo for them. It stays open while
// it's used and goes back to the logo after BAR_IDLE_MS without use.

const BAR_IDLE_MS = 10_000;
let barTimer = 0;

const barOpen = () => $('#bar').classList.contains('open');

/** Sets the pill's width to what it currently shows, so the change of width can glide. */
function sizeBar() {
  const bar = $('#bar');
  const border = bar.offsetWidth - bar.clientWidth;
  const w = barOpen()
    ? $('#bar-tools').scrollWidth
    : $('#brand span').offsetWidth + parseFloat(getComputedStyle($('#brand')).paddingLeft) + parseFloat(getComputedStyle($('#brand')).paddingRight);
  bar.style.setProperty('--w', `${Math.ceil(w + border)}px`);
}

function showBar() {
  if (!barOpen()) {
    $('#bar').classList.add('open');
    sizeBar();
  }
  armBar();
}

function armBar() {
  clearTimeout(barTimer);
  barTimer = setTimeout(hideBarIfIdle, BAR_IDLE_MS);
}

function hideBarIfIdle() {
  const bar = $('#bar');
  const typing = bar.contains(document.activeElement) && document.activeElement.matches('input, select, textarea');
  // still in use: pointer resting on it, typing in it, or a dialog from it open
  if (typing || bar.matches(':hover') || $('#who').matches(':hover') || document.querySelector('dialog[open]')) return armBar();
  showWho(false);
  if (bar.contains(document.activeElement)) document.activeElement.blur();
  bar.classList.remove('open');
  sizeBar();
}

// True size: a CSS mm is rarely a real mm on screen, so the scale comes from a calibration against a bank
// card (ISO/IEC 7810 ID-1, 85.6 × 53.98 mm), kept in the settings as screen px per real mm
const pxPerMm = () => (settings.pxPerMm ? settings.pxPerMm / devicePixelRatio : PX_PER_MM);
const trueScale = () => pxPerMm() / PX_PER_MM;
let calibDraft = null; // device px per mm, once the slider was moved
function openCalib() {
  const box = $('#calib');
  const range = $('#ppm');
  const show = (v, moved = true) => {
    if (moved) calibDraft = v;
    range.value = v;
    $('#card').style.width = `${(85.6 * v) / devicePixelRatio}px`;
    $('#card').style.height = `${(53.98 * v) / devicePixelRatio}px`;
    settings = { ...settings, pxPerMm: v };
    layout();
  };
  if (S.zoom !== 'true') { S.zoom = 'true'; }
  show(settings.pxPerMm || PX_PER_MM * devicePixelRatio, false); // closed untouched, nothing is saved
  range.min = 2 * devicePixelRatio; range.max = 10 * devicePixelRatio;
  range.oninput = () => show(+range.value);
  centerPage();
  box.classList.add('open');
  range.focus();
}
function closeCalib() {
  const box = $('#calib');
  if (!box.classList.contains('open')) return;
  box.classList.remove('open');
  if (calibDraft) saveSetting('pxPerMm', Math.round(calibDraft * 100) / 100);
  else settings = loadSettings();
  calibDraft = null;
  layout();
  centerPage();
}

function zoomBy(kind, event) {
  if (kind === 'true' && (!settings.pxPerMm || S.zoom === 'true')) return openCalib();
  if (kind === 'fit' || kind === 'true') S.zoom = kind;
  else {
    const current = S.zoom === 'fit' ? S.scale / trueScale() : S.zoom === 'true' ? 1 : S.zoom;
    const next = kind === '+' ? ZOOM_STEPS.find(n => n > current) : ZOOM_STEPS.findLast(n => n < current);
    if (!next) return;
    S.zoom = next === 1 ? 'true' : next;
  }
  const anchor = event && (event.target.closest('.slot') || slots.get(visiblePageId())?.slot);
  const before = anchor?.getBoundingClientRect();
  layout();
  if (!anchor) return centerPage();
  // Keep the same point on the paper under the pointer across the layout change.
  const after = anchor.getBoundingClientRect();
  $('#stage').scrollBy({
    left: after.left - before.left + (event.clientX - before.left) * (after.width / before.width - 1),
    top: after.top - before.top + (event.clientY - before.top) * (after.height / before.height - 1),
    behavior: 'instant',
  });
}

function askName() {
  return new Promise((resolve) => {
    if (S.me.name) return resolve();
    const dlg = $('#name-dlg');
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    dlg.onclose = () => {
      S.me.name = dlg.querySelector('[name=name]').value.trim().slice(0, 24) || 'anon';
      localStorage.setItem('name', S.me.name);
      resolve();
    };
    dlg.showModal();
  });
}

// ---------------------------------------------------------------------------
// Boot

function onFirstLoad() {
  layout();
  fullRender();
  requestAnimationFrame(centerPage);
  emit(reg, 'ready', api);
  // magazine mode's code (three.js, ~1 MB) fetched while nothing else happens, so its button opens it at once
  // (and the styles and fonts its live pages are drawn with)
  (window.requestIdleCallback || setTimeout)(() => {
    import('./mag.js').then((m) => { mag ||= m; }).catch(() => {});
    import('./page-picture.js').then((m) => m.warmPagePicture()).catch(() => {});
  }, { timeout: 4000 });
}

async function boot() {
  const { failed } = await loadPlugins(api);
  if (failed.length) setTimeout(() => toast(`Plugin failed to load: ${failed.join(', ')}`, 6000), 500);
  settings = loadSettings();
  await askName();

  // there is one zine: everyone works on the same one
  const list = await fetch('/api/zines').then((r) => r.json());
  const zineId = list.find((z) => !z.archived)?.id || list[0]?.id;
  // /#p=<page id> opens that page, /#panel (or /panel) opens the panel
  const hash = new URLSearchParams(location.hash.slice(1));
  const deep = hash.get('p');
  if (deep) S.pageId = S.deepPage = deep;
  const wantPanel = hash.has('panel');
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  mountPanel({
    reg,
    api,
    zine: () => S.zine,
    peers: () => S.peers,
    self: () => presencePayload().p,
    send: (op) => submit(op),
    goToPage: async (id, closed) => {
      if (!mag?.magOpen()) return goToPage(id);
      await closed;
      if (!panelOpen()) mag.magGoToPage(id);
    },
    onToggle: (open) => {
      $('#info-btn').setAttribute('aria-pressed', String(open));
      if (open) select(null);
    },
  });
  $('#info-btn').addEventListener('click', (e) => {
    e.preventDefault();
    togglePanel();
  });
  $('#mag-btn').addEventListener('click', toggleMag);
  setupPanel();
  applySettings();
  onSettingsChange((next, key) => {
    settings = next;
    applySettings();
    if (key === 'refactor:settings') layout();
    if (key === 'name') S.me.name = localStorage.getItem('name') || S.me.name;
    sendPresence(true);
    armBar();
    schedule('overlay');
  });
  connect(zineId);
  if (wantPanel) openPanel();

  const stage = $('#stage');
  // Trackpad pinches arrive as a stream of small Ctrl+wheel events.
  let pinch = 0, lastPinch = 0;
  stage.addEventListener('wheel', e => {
    if (!e.ctrlKey || !e.deltaY || mag?.magOpen()) return;
    e.preventDefault();
    if (S.drag || !slots.size) return;
    if (e.timeStamp - lastPinch > 180 || pinch * e.deltaY < 0) pinch = 0;
    lastPinch = e.timeStamp;
    pinch += e.deltaY;
    if (!e.deltaMode && Math.abs(pinch) < 16) return;
    zoomBy(pinch < 0 ? '+' : '-', e);
    pinch = 0;
  }, { passive: false });
  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('pointermove', onPointerMove);
  stage.addEventListener('pointerup', onPointerUp);
  stage.addEventListener('pointercancel', onPointerUp);
  stage.addEventListener('pointerleave', () => {
    presence.cursor = null;
    sendPresence();
  });
  stage.addEventListener('dblclick', (e) => {
    const n = e.target.closest('.slot.current .page .el');
    if (n && S.editing?.id !== n.dataset.id) startEdit(n.dataset.id);
  });
  stage.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('x-spread')) e.preventDefault();
  });
  stage.addEventListener('drop', async (e) => {
    if (e.dataTransfer.types.includes('x-spread')) return;
    e.preventDefault();
    // dropped on a page: it goes there (otherwise onto the current page, wherever it fits)
    const slot = e.target.closest('.slot');
    if (slot && slot.dataset.page !== S.pageId) goToPage(slot.dataset.page, { scroll: false });
    const at = slot ? toMm(e) : null;
    if (!(await runDropHandlers(e.dataTransfer, at))) toast("Don't know what to do with that");
  });
  new ResizeObserver(layout).observe(stage);

  document.addEventListener('keydown', onKey);
  document.addEventListener('copy', onCopy);
  document.addEventListener('paste', onPaste);
  for (const [el, on] of [[$('#presence'), true], [$('#who'), true]]) {
    el.addEventListener('pointerenter', () => showWho(on));
    el.addEventListener('pointerleave', () => showWho(false));
  }
  $('#presence').addEventListener('focus', () => showWho(true));
  $('#presence').addEventListener('blur', () => showWho(false));
  $('#presence').addEventListener('click', () => showWho(!$('#who').classList.contains('show'))); // touch
  $('#zoom').addEventListener('click', (e) => e.target.dataset.zoom && zoomBy(e.target.dataset.zoom));
  $('#calib').addEventListener('pointerdown', (e) => { if (!e.target.closest('.calib-box')) closeCalib(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#calib').classList.contains('open')) { e.stopImmediatePropagation(); e.preventDefault(); closeCalib(); } }, true);
  addEventListener('refactor:calibrate', () => openCalib());
  const bar = $('#bar');
  bar.addEventListener('pointerenter', (e) => e.pointerType !== 'touch' && showBar());
  bar.addEventListener('pointermove', () => barOpen() && armBar(), { passive: true });
  bar.addEventListener('pointerdown', showBar); // also how touch screens open it
  window.addEventListener('resize', sizeBar);
  // the first size is set without the glide, once the logo font is in (it changes the logo's width), so the pill
  // starts at its real width instead of widening on load
  bar.classList.add('instant');
  sizeBar();
  document.fonts.load('20px Sharp').catch(() => {}).then(() => {
    sizeBar();
    requestAnimationFrame(() => requestAnimationFrame(() => bar.classList.remove('instant')));
  });
  $('#bar').addEventListener('focusin', armBar);
  $('#bar').addEventListener('input', armBar);

  window.addEventListener('beforeunload', () => {
    for (const id of [...S.throttled.keys()]) flush(id);
  });
}

boot();
