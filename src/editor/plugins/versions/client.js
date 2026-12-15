export default function versions(zine) {
  if (zine.mode !== 'editor') return;
  const { h } = zine;
  const send = (action, n) => zine.send('versions', { action, n });
  const number = n => String(n).padStart(3, '0');
  const track = h('div.version-track', { role: 'listbox', 'aria-label': 'Versions', tabIndex: 0 });
  const wheel = h('aside.version-wheel', { hidden: true }, h('span', 'versions'), track);
  const pages = h('div.version-pages');
  const info = h('span', { role: 'status' });
  const live = h('button', { onclick: close }, 'live');
  const restore = h('button.accent', { onclick: restoreVersion }, 'restore');
  const dialog = h('dialog.version-preview', { 'aria-label': 'Version preview' },
    pages, h('div.version-controls.card', info, live, restore));
  document.body.append(wheel, dialog);
  let history = [], more = false, loading = false, selected = 0, anchor, request, head;

  function draw() {
    const index = history.findIndex(item => item.n === selected);
    wheel.hidden = !history.length;
    if (more && !loading && index >= history.length - 10) {
      loading = true;
      send('older', history.at(-1).n);
    }
    const keep = new Set();
    for (let i = Math.max(0, index - 4); i < Math.min(history.length, index + 5); i++) {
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
      button.style.transform = `translateY(${d * (30 - distance * 1.6)}px) scale(${1 - distance * 0.1})`;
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
    document.body.append(wheel);
    pages.replaceChildren();
    draw();
  }

  function select(n) {
    if (n === undefined) return zine.toast('No earlier versions');
    if (!n) return close();
    if (n === selected) return;
    selected = n;
    if (!dialog.open) {
      anchor = zine.visiblePageId();
      dialog.append(wheel);
      dialog.showModal();
      track.focus({ preventScroll: true });
    }
    restore.hidden = !zine.admin;
    restore.disabled = true;
    info.textContent = `version ${number(n)} …`;
    pages.classList.add('loading');
    draw();
    clearTimeout(request);
    request = setTimeout(() => send('preview', n), 220);
  }

  function step(delta) {
    const index = history.findIndex(item => item.n === selected);
    const next = history[index + delta];
    if (next) select(next.n);
  }

  function scale() {
    const mobile = innerWidth <= 760;
    const available = pages.clientWidth - (mobile ? 72 : 172);
    const width = zine.PAGE.w * 96 / 25.4 * (mobile ? 1 : 2);
    pages.style.setProperty('--s', Math.min(1.3, available / width));
  }
  window.addEventListener('resize', () => { if (dialog.open) scale(); });

  function show(doc) {
    scale();
    const scroll = pages.scrollTop;
    const first = !pages.childElementCount;
    const spreads = [];
    let target;
    doc.pages.forEach((page, i) => {
      if (i % 2 === 0) spreads.push(h('div.spread-pages'));
      const paper = h('div.page');
      zine.renderPreview(paper, doc, i);
      const slot = h('div.slot', h('div.sheet', paper));
      spreads.at(-1).append(slot);
      if (page.id === anchor) target = slot;
    });
    pages.replaceChildren(...spreads);
    if (first && target) target.scrollIntoView({ block: 'center', inline: 'nearest' });
    else pages.scrollTop = scroll;
    pages.classList.remove('loading');
    const entry = history.find(item => item.n === selected);
    const date = new Date(entry.at);
    const time = date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString() : date.toLocaleString();
    info.replaceChildren(h('span', `version ${number(selected)}`), h('span', time), h('span', `${doc.pages.length} pages`));
    restore.disabled = false;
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
    } else if (e.target === track && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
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
