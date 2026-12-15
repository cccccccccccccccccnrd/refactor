import { PERSONALITIES } from './personalities.js';

const methods = Object.keys(PERSONALITIES.writer);

export default function (zine) {
  if (zine.mode !== 'editor') return;
  let controls;
  zine.on('panel', (_, admin) => { controls = admin; });
  zine.on('connect', () => {
    if (!zine.admin) return;
    if (!zine.bots) mount(zine, controls);
    zine.send('bots', { action: 'status' });
  });
}

function mount(zine, controls) {
  const { h } = zine;
  const manage = (command) => zine.send('bots', { action: 'group', command });
  const toggle = h('button', { type: 'button', disabled: true }, 'start bots');
  const fewer = h('button', { 'aria-label': 'one bot fewer', title: 'one bot fewer', onclick: () => manage('remove') }, '−');
  const more = h('button', { 'aria-label': 'one more bot', title: 'one more bot', onclick: () => manage('add') }, '+');
  const bar = controls.querySelector('.p-admin-bar');
  bar.prepend(toggle);
  bar.append(h('div.seg.p-seg.bot-count', fewer, more));

  let session = null;
  function stop(message, notify = true) {
    if (session) {
      clearTimeout(session.timer);
      session.port?.close();
      session.frame?.remove();
      if (notify) zine.send('bots', { action: 'stop' });
      session = null;
    }
    if (message) console.warn('[bots]', message);
  }
  // The watchdog times the script's decisions, not the server's typing or movement.
  function resume(bot) {
    clearTimeout(bot.timer);
    bot.timer = setTimeout(() => stop('Bot timed out.'), 2000);
    bot.port.postMessage({ width: zine.PAGE.w, height: zine.PAGE.h, pages: zine.state.pages.length - 2 });
  }
  function run(bot) {
    const frame = bot.frame = h('iframe', { hidden: true, title: 'Bot runner', src: '/plugins/bots/runner.html' });
    frame.setAttribute('sandbox', 'allow-scripts');
    const { port1, port2 } = new MessageChannel();
    bot.port = port1;
    port1.onmessage = ({ data }) => {
      if (session !== bot) return;
      clearTimeout(bot.timer);
      if (typeof data?.error === 'string') return stop(data.error);
      if (data?.finished === true) {
        port1.close();
        frame.remove();
        console.info(`[bots] ${bot.name} finished. Run zine.bots.stop() to clear its work.`);
        return;
      }
      if (typeof data?.name !== 'string') return stop('Invalid bot action.');
      if (!zine.send('bots', { action: 'call', name: data.name, arg: data.arg })) return stop('Disconnected');
      bot.timer = setTimeout(() => stop('Action timed out.'), 300000);
    };
    frame.onload = () => {
      if (session !== bot) return;
      frame.contentWindow.postMessage({ script: bot.script, methods }, '*', [port2]);
      resume(bot);
    };
    document.body.append(frame);
  }

  zine.bots = {
    start(script) {
      if (session) throw new Error('Stop the current script first.');
      if (typeof script !== 'string' || !script.trim() || script.length > 8192) throw new Error('Expected 1–8192 characters of JavaScript.');
      if (!zine.admin || !zine.send('bots', { action: 'start' })) throw new Error('Connect locally to run a bot.');
      session = { script, timer: setTimeout(() => stop('Could not start bot.'), 5000) };
    },
    stop: () => stop(),
  };
  zine.on('plugin:bots', (msg) => {
    if (!zine.admin) return;
    if (msg.count !== undefined) {
      const { count, max, script: running } = msg;
      toggle.disabled = false;
      toggle.textContent = count ? `stop ${count} bot${count === 1 ? '' : 's'}` : 'start bots';
      toggle.title = count ? 'Stop the group' : 'Start 10 bots';
      toggle.onclick = () => manage(count ? 'stop' : 'start');
      fewer.disabled = count <= 1;
      more.disabled = count + Number(!!running) >= max;
      return;
    }
    if (!session) return;
    if (msg.error) return stop(msg.error, false);
    if (msg.started && !session.frame) {
      session.name = msg.name;
      run(session);
    }
    if (msg.done && session.port) resume(session);
  });
  zine.on('disconnect', () => stop(null, false));
}
