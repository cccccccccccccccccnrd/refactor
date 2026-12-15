import { ACTIONS, BEHAVIORS, PERSONALITIES } from './personalities.js';

function example(weights) {
  if (!weights) return `// try your own actions here
while (true) {
  await bot.wander();
  await bot.write('hello congress');
  await bot.sleep(2000);
}`;
  const choices = Object.entries(weights).map(([action, weight]) => `    ${action}: ${weight},`).join('\n');
  return `while (true) {
  await bot.choose({
${choices}
  });
}`;
}

export default function (zine) {
  if (zine.mode !== 'editor') return;
  zine.on('panel', (_, strip, pin) => mount(zine, strip, pin));
}

function mount(zine, strip, pin) {
  const { h } = zine;
  const bots = new Map();
  let nextRun = 0;
  let connected = false;
  // Reuse the last script's storage key so existing code and drafts survive.
  const previous = localStorage.getItem('refactor:bot:selected');
  const name = previous === 'custom' || Object.hasOwn(PERSONALITIES, previous) ? previous : 'writer';
  const key = 'refactor:bot:' + name;
  const starterProgram = example(BEHAVIORS[name]);
  let script = localStorage.getItem(key) || starterProgram;
  // Older autosaved starters can have custom weights. Leave other programs and drafts alone.
  const starter = script.replace(/^\/\/ higher numbers make an action more likely\n/, '').trim();
  if (starter.startsWith('while (true) {\n  await bot.choose({\n') && starter.endsWith('\n  });\n}') &&
      starter.split('\n').slice(2, -2).every(line => /^\s*\w+:\s*\d+(?:\.\d+)?,?$/.test(line))) {
    script = script.replace(/^[ \t]*remove(?:Spread)?: .*\n/gm, '');
    if (name !== 'custom' && script.trim().endsWith(example(PERSONALITIES[name]))) script = starterProgram;
  }
  const edit = h('button.hold-pressed', { 'aria-expanded': 'false', onclick: toggleEditor }, 'bot program');
  const status = h('span.bot-status', { role: 'status' });
  const fewer = h('button', { 'aria-label': 'one bot fewer', title: 'one bot fewer', onclick: () => stop([...bots.values()].at(-1)) }, '−');
  const count = h('output', { 'aria-label': 'your bots' });
  const more = h('button', { 'aria-label': 'one more bot', title: 'one more bot', onclick: () => {
    if (!editor || editor.applyScript?.()) add();
  } }, '+');
  strip.append(h('div.bot-bar', edit, status, h('div.seg.p-seg.bot-count', fewer, count, more)));

  let saveStatus, saveTimer;
  function showSaveStatus(label) {
    clearTimeout(saveTimer);
    saveStatus = label;
    update();
    if (label) saveTimer = setTimeout(() => showSaveStatus(null), label === 'saving…' ? 700 : 2500);
  }

  function update(error) {
    const states = [...bots.values()].map((bot) => bot.state);
    edit.classList.toggle('running', states.includes('running'));
    let label = 'idle';
    if (!connected) label = 'offline';
    else if (error) label = 'error';
    else if (saveStatus) label = saveStatus;
    else if (states.includes('starting')) label = 'starting';
    else if (states.includes('running')) label = states.includes('finished') ? '1 running' : 'running';
    else if (bots.size) label = 'finished';
    if (status.textContent !== label) status.textContent = label;
    if (count.value !== String(bots.size)) count.value = String(bots.size);
    fewer.disabled = !bots.size;
    more.disabled = !connected || bots.size >= 2;
  }
  function change(text) {
    const previous = [...bots.values()];
    for (const bot of bots.values()) stop(bot);
    script = text;
    for (const bot of previous) add(bot.cleanup);
    update();
  }

  let editor;
  function closeEditor() {
    if (!editor) return;
    editor.destroy?.();
    editor.remove();
    editor = null;
    edit.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', outside, true);
  }
  function outside(e) {
    if (!editor.contains(e.target) && !strip.contains(e.target)) closeEditor();
  }
  async function toggleEditor() {
    if (editor) return closeEditor();
    const host = editor = h('div.bot-code');
    edit.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', outside, true);
    try {
      const { editScript } = await import('./editor.js');
      if (editor !== host) return;
      strip.before(host);
      host.destroy = editScript(host, key, script, change, zine.toast, showSaveStatus);
      host.onkeydown = (e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        closeEditor();
        edit.focus();
      };
    } catch (e) {
      closeEditor();
      zine.toast(`Could not open bot program: ${e.message}`);
    }
  }
  zine.on('panelClose', closeEditor);

  function add(cleanup = false) {
    if (!connected || bots.size >= 2) return;
    const run = ++nextRun;
    if (!zine.send('bots', { action: 'start', run, cleanup })) return zine.toast('Disconnected');
    const bot = { run, cleanup, state: 'starting' };
    bots.set(run, bot);
    bot.timer = setTimeout(() => stop(bot, 'Could not start bot.'), 5000);
    update();
  }
  function stop(bot, message, notify = true) {
    if (!bots.delete(bot.run)) return;
    clearTimeout(bot.timer);
    bot.port?.close();
    bot.frame?.remove();
    if (notify) zine.send('bots', { action: 'stop', run: bot.run });
    if (message) zine.toast(message);
    update(message);
  }
  // The watchdog times the script's decisions, not the server's typing or movement.
  function resume(bot) {
    clearTimeout(bot.timer);
    bot.timer = setTimeout(() => stop(bot, 'Bot timed out.'), 2000);
    bot.port.postMessage({ width: zine.PAGE.w, height: zine.PAGE.h, pages: zine.state.pages.length - 2 });
  }
  function run(bot) {
    const frame = bot.frame = h('iframe', { hidden: true, title: 'Bot runner', src: '/plugins/bots/runner.html' });
    frame.setAttribute('sandbox', 'allow-scripts');
    const { port1, port2 } = new MessageChannel();
    bot.port = port1;
    port1.onmessage = ({ data }) => {
      if (!bots.has(bot.run)) return;
      clearTimeout(bot.timer);
      if (typeof data?.error === 'string') return stop(bot, data.error);
      if (data?.finished === true) {
        port1.close();
        frame.remove();
        bot.state = 'finished';
        update();
        return;
      }
      if (typeof data?.name !== 'string') return stop(bot, 'Invalid bot action.');
      if (!zine.send('bots', { action: 'call', run: bot.run, name: data.name, arg: data.arg })) return stop(bot, 'Disconnected');
      if (bot.state === 'starting') {
        bot.state = 'running';
        update();
      }
      bot.timer = setTimeout(() => stop(bot, 'Action timed out.'), 300000);
    };
    frame.onload = () => {
      if (!bots.has(bot.run)) return;
      frame.contentWindow.postMessage({ script, methods: ACTIONS }, '*', [port2]);
      resume(bot);
    };
    document.body.append(frame);
  }

  zine.bots = {
    start(text = script) {
      if (!connected) throw new Error('Connect to run a bot.');
      if (bots.size >= 2) throw new Error('You can run up to two bots.');
      if (typeof text !== 'string' || !text.trim() || text.length > 8192) throw new Error('Expected 1–8192 characters of JavaScript.');
      if (text !== script) {
        if (bots.size) throw new Error('Both bots must use the same program.');
        script = text;
      }
      add();
    },
    stop() { for (const bot of bots.values()) stop(bot); },
  };
  zine.on('plugin:bots', (msg) => {
    const bot = bots.get(msg.run);
    if (!bot) return;
    if (msg.error) return stop(bot, msg.error, false);
    if (msg.started && !bot.frame) {
      const checkbox = h('input', {
        type: 'checkbox', checked: bot.cleanup, 'aria-label': 'clean up after this bot',
        onchange() {
          if (zine.send('bots', { action: 'cleanup', run: bot.run, cleanup: checkbox.checked })) bot.cleanup = checkbox.checked;
          else checkbox.checked = bot.cleanup;
        },
      });
      pin(msg.peerId, h('label.bot-cleanup', { title: 'Remove untouched work when this bot stops' }, checkbox, 'clean up'));
      run(bot);
    }
    if (msg.done && bot.port) resume(bot);
  });
  zine.on('connect', () => { connected = true; update(); });
  zine.on('reset', () => {
    for (const bot of bots.values()) stop(bot, null, false);
  });
  zine.on('disconnect', () => {
    connected = false;
    for (const bot of bots.values()) stop(bot, null, false);
    update();
  });
  update();
}
