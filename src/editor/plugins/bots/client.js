import { PERSONALITIES } from './personalities.js';

const methods = Object.keys(PERSONALITIES.writer);
const presets = { ...PERSONALITIES, custom: null };
const key = 'refactor:bot:';

function example(name) {
  const weights = presets[name];
  if (!weights) return `// try your own actions here
while (true) {
  await bot.wander();
  await bot.write('hello congress');
  await bot.sleep(2000);
}`;
  const choices = Object.entries(weights).map(([action, weight]) => `    ${action}: ${weight},`).join('\n');
  return `// higher numbers make an action more likely
while (true) {
  await bot.choose({
${choices}
  });
}`;
}

export default function (zine) {
  if (zine.mode !== 'editor') return;
  zine.on('panel', (_, strip) => mount(zine, strip));
}

function mount(zine, strip) {
  const { h } = zine;
  const bots = new Map();
  let nextRun = 0;
  let connected = false;
  const select = h('select', { 'aria-label': 'script' }, ...Object.keys(presets).map((name) => h('option', { value: name }, name)));
  const saved = localStorage.getItem(key + 'selected');
  if (Object.hasOwn(presets, saved)) select.value = saved;
  const source = () => localStorage.getItem(key + select.value) || example(select.value);
  let script = source();
  const edit = h('button', { 'aria-haspopup': 'dialog', onclick: openEditor }, 'edit');
  const fewer = h('button', { 'aria-label': 'one bot fewer', title: 'one bot fewer', onclick: () => stop([...bots.values()].at(-1)) }, '−');
  const count = h('output', { 'aria-label': 'your bots' });
  const more = h('button', { 'aria-label': 'one more bot', title: 'one more bot', onclick: add }, '+');
  strip.append(h('div.bot-bar', h('label.bot-script', select, h('span', 'script')), edit, h('div.seg.p-seg.bot-count', fewer, count, more)));

  function update() {
    select.title = `script: ${select.value}`;
    edit.title = `edit ${select.value}`;
    count.value = String(bots.size);
    fewer.disabled = !bots.size;
    more.disabled = !connected || bots.size >= 2;
  }
  function change(text) {
    const n = bots.size;
    for (const bot of bots.values()) stop(bot);
    script = text;
    for (let i = 0; i < n; i++) add();
    update();
  }
  select.onchange = () => {
    localStorage.setItem(key + 'selected', select.value);
    change(source());
  };

  function openEditor() {
    const code = h('textarea', { value: script, maxLength: 8192, required: true, spellcheck: false, autocapitalize: 'off', 'aria-label': 'bot script' });
    const dialog = h('dialog.bot-editor', { 'aria-labelledby': 'bot-title' },
      h('form', { method: 'dialog', onsubmit: (event) => {
        if (!code.value.trim()) {
          event.preventDefault();
          code.setCustomValidity('Enter a script.');
          code.reportValidity();
          return;
        }
        localStorage.setItem(key + select.value, code.value);
        if (code.value !== script) change(code.value);
      } },
        h('h2', { id: 'bot-title' }, `edit ${select.value}`), code,
        h('div.note', bots.size ? 'saving changes restarts your bots.' : 'save, then use + to start a bot.'),
        h('div.row', h('button', { type: 'button', onclick: () => dialog.close() }, 'cancel'), h('button.accent', { type: 'submit' }, 'save'))));
    code.oninput = () => code.setCustomValidity('');
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    code.focus();
  }

  function add() {
    if (!connected || bots.size >= 2) return;
    const run = ++nextRun;
    if (!zine.send('bots', { action: 'start', run })) return zine.toast('Disconnected');
    const bot = { run };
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
    update();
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
        return;
      }
      if (typeof data?.name !== 'string') return stop(bot, 'Invalid bot action.');
      if (!zine.send('bots', { action: 'call', run: bot.run, name: data.name, arg: data.arg })) return stop(bot, 'Disconnected');
      bot.timer = setTimeout(() => stop(bot, 'Action timed out.'), 300000);
    };
    frame.onload = () => {
      if (!bots.has(bot.run)) return;
      frame.contentWindow.postMessage({ script, methods }, '*', [port2]);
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
        if (bots.size) throw new Error('Both bots must use the same script.');
        select.value = 'custom';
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
    if (msg.started && !bot.frame) run(bot);
    if (msg.done && bot.port) resume(bot);
  });
  zine.on('connect', () => { connected = true; update(); });
  zine.on('disconnect', () => {
    connected = false;
    for (const bot of bots.values()) stop(bot, null, false);
    update();
  });
  update();
}
