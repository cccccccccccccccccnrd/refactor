import { wheelScale, wheelStep } from '/wheel.js';

export default function versions(zine) {
  if (zine.mode !== 'editor') return;
  const { h } = zine;
  const send = (action, n) => zine.send('versions', { action, n });
  const number = n => String(n).padStart(3, '0');
  const track = h('div.version-track', { role: 'listbox', 'aria-label': 'Versions', tabIndex: 0 });
  const wheel = h('aside.version-wheel', { hidden: true }, track);
  const stack = h('div.version-doc');
  const pages = h('div.version-pages', stack);
  const version = h('span'), timestamp = h('span'), count = h('span');
  const info = h('span', { role: 'status' }, version, timestamp, count);
  const live = h('button', { onclick: close }, 'live');
  const restore = h('button.accent', { onclick: restoreVersion }, 'restore');
  const dialog = h('dialog.version-preview', { 'aria-label': 'Version preview' },
    pages, h('div.version-controls.card', info, live, restore));
  document.body.append(wheel, dialog);
  let history = [], more = false, loading = false, selected = 0, request, head, lastRequest = 0;

  const offsets = [0];
  for (let d = 1; d <= 4; d++) offsets.push(offsets[d - 1] + wheelStep(d, 30, 30));

  function draw() {
    const index = history.findIndex(item => item.n === selected);
    wheel.hidden = !history.length;
    if (more && !loading && index >= history.length - 10) {
      loading = true;
      send('older', history.at(-1).n);
    }
    const keep = new Set();
    for (let i = Math.max(0, index - offsets.length + 1); i < Math.min(history.length, index + offsets.length); i++) {
      const { n, at } = history[i];
      let button = track.querySelector(`[data-version="${n}"]`);
      if (!button) {
        button = h('button', { role: 'option', tabIndex: -1, 'data-version': n, id: `version-${n}`,
          title: n ? new Date(at).toLocaleString() : 'live · browse versions',
          onclick: () => select(n || (selected ? 0 : history[1]?.n)) }, n ? number(n) : 'live');
        track.append(button);
      }
      if (!n) button.textContent = !selected && head ? number(head) : 'live';
      keep.add(button);
      const d = i - index, distance = Math.abs(d);
      button.style.transform = `translateY(${Math.sign(d) * offsets[distance]}px) scale(${wheelScale(d)})`;
      button.style.opacity = String(1 - distance * 0.21);
      button.setAttribute('aria-selected', String(d === 0));
    }
    for (const button of [...track.children]) if (!keep.has(button)) button.remove();
    track.setAttribute('aria-activedescendant', `version-${selected}`);
  }

  function close() {
    clearTimeout(request);
    selected = 0;
    dialog.close();
    dialog.classList.remove('ready');
    document.body.append(wheel);
    stack.replaceChildren();
    draw();
  }

  function select(n) {
    if (n === undefined) return zine.toast('No earlier versions');
    if (!n) return close();
    if (n === selected) return;
    selected = n;
    if (!dialog.open) {
      dialog.append(wheel);
      dialog.showModal();
      track.focus({ preventScroll: true });
    }
    restore.hidden = !zine.admin;
    restore.disabled = true;
    const date = new Date(history.find(item => item.n === n).at);
    version.textContent = `version ${number(n)}`;
    timestamp.textContent = date.toLocaleString();
    count.textContent = '';
    draw();
    clearTimeout(request);
    request = setTimeout(() => {
      lastRequest = performance.now();
      send('preview', n);
    }, Math.max(0, lastRequest + 130 - performance.now()));
  }

  function step(delta) {
    const index = history.findIndex(item => item.n === selected);
    const next = history[index + delta];
    if (next) select(next.n);
  }

  function show(doc) {
    stack.style.setProperty('--s', document.querySelector('#doc').style.getPropertyValue('--s'));
    const existing = stack.querySelectorAll('.slot');
    if (existing.length === doc.pages.length && doc.pages.every((page, i) => existing[i].dataset.page === page.id)) {
      // Keep the DOM, cached images and scroll offsets intact for ordinary edits.
      doc.pages.forEach((_, i) => zine.renderPreview(existing[i].querySelector('.page'), doc, i));
    } else {
      layout(doc);
    }
    count.textContent = `${doc.pages.length} pages`;
    restore.disabled = false;
  }

  function layout(doc) {
    // Match the live viewport on entry, then follow any manual scrolling in history.
    const first = !stack.childElementCount;
    const source = first ? document.querySelector('#doc') : stack;
    const slots = [...source.querySelectorAll('.slot')];
    const visible = first && zine.visiblePageId();
    let anchor, before, nearest = Infinity;
    for (const slot of slots) {
      if (!slot.dataset.page) continue;
      const rect = slot.getBoundingClientRect();
      if (rect.left >= innerWidth || rect.right <= 0) continue;
      const distance = Math.abs(rect.top + rect.height / 2 - innerHeight / 2);
      if (distance < nearest || slot.dataset.page === visible) {
        anchor = slot;
        before = rect;
        nearest = distance;
        if (slot.dataset.page === visible) break;
      }
    }
    if (!anchor) return;
    const id = anchor.dataset.page;
    const reuse = new Map(first ? [] : slots.filter(slot => slot.querySelector('.page')).map(slot => [slot.dataset.page, slot]));
    const spreads = [];
    let target;
    doc.pages.forEach((page, i) => {
      if (i % 2 === 0) spreads.push(h('div.spread-pages'));
      const slot = reuse.get(page.id) || h('div.slot', { 'data-page': page.id },
        h('div.paper-clip', h('div.sheet', h('div.page'))));
      zine.renderPreview(slot.querySelector('.page'), doc, i);
      spreads.at(-1).append(slot);
      if (page.id === id) target = slot;
    });
    if (!target) {
      // Don't substitute an unrelated spread when the selected one didn't exist yet.
      const index = slots.indexOf(anchor);
      target = h('div.slot', { 'data-page': id }, 'page not in this version');
      const blank = h('div.slot');
      spreads.splice(Math.floor(index / 2), 0, h('div.spread-pages.missing', ...(index % 2 ? [blank, target] : [target, blank])));
    }
    stack.replaceChildren(...spreads);
    dialog.classList.add('ready');
    const after = target.getBoundingClientRect();
    pages.scrollBy({ left: after.left - before.left, top: after.top - before.top, behavior: 'instant' });
  }

  function restoreVersion() {
    if (!zine.admin || !selected || restore.disabled) return;
    if (!confirm(`Restore version ${number(selected)} for everyone? The current zine will be saved and all bots stopped.`)) return;
    restore.disabled = true;
    send('restore', selected);
  }

  dialog.oncancel = e => { e.preventDefault(); close(); };
  let lastWheel = 0;
  track.addEventListener('wheel', e => {
    if (e.ctrlKey || !e.deltaY) return;
    e.preventDefault();
    if (e.timeStamp - lastWheel < 100) return;
    lastWheel = e.timeStamp;
    step(Math.sign(e.deltaY));
  }, { passive: false });
  let touchY, swiped;
  track.addEventListener('click', e => {
    if (swiped && e.detail) e.stopPropagation();
    swiped = false;
  }, true);
  track.onpointerdown = e => {
    swiped = false;
    if (e.pointerType === 'touch') touchY = e.clientY;
  };
  track.onpointermove = e => {
    if (e.pointerType !== 'touch' || touchY == null || Math.abs(touchY - e.clientY) < 28) return;
    swiped = true;
    step(Math.sign(touchY - e.clientY));
    touchY = e.clientY;
  };
  track.onpointerup = track.onpointercancel = () => { touchY = null; };
  document.addEventListener('keydown', e => {
    if (wheel.hidden || e.isComposing || e.target.isContentEditable || e.target.matches('input,textarea,select')) return;
    if (!dialog.open && (zine.panelOpen() || document.querySelector('dialog[open], #mag.in, #calib.open'))) return;
    if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === 'KeyZ') {
      if (!history[1]) zine.toast('No earlier versions');
      else step(1);
    } else if ((e.target === track || track.matches(':hover')) && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
      step(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.target === track && e.key === 'Enter' && !selected) select(history[1]?.n);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  zine.on('connect', () => send('list'));
  zine.on('disconnect', () => { history = []; more = loading = false; close(); });
  zine.on('reset', close);
  zine.on('plugin:versions', msg => {
    if (msg.error) {
      if (dialog.open) close();
      zine.toast(msg.error);
    } else if (msg.entries) {
      head = msg.dirty ? null : msg.entries.at(-1)?.n;
      const older = msg.more ? history.filter(item => item.n && item.n < msg.entries[0].n) : [];
      if (!older.length) more = msg.more;
      history = [{ n: 0 }, ...msg.entries.reverse().slice(msg.dirty ? 0 : 1), ...older];
      if (selected && !history.some(item => item.n === selected)) close();
      else draw();
    } else if (msg.older) {
      loading = false;
      more = msg.more;
      history.push(...msg.older.reverse());
      draw();
    } else if (msg.snapshot && msg.n === selected) show(msg.snapshot);
  });
}
