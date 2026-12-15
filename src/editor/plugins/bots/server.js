import { BotActions, freeName, MAX_BOTS } from './engine.js';
import { PERSONALITIES } from './personalities.js';
import { FORMATS, newId } from '../../server/store.js';

// Only these high-level actions cross the wire. In particular, never accept an op,
// an element id, a drag target or a method name chosen from the bot's prototype.
const actions = new Set(Object.keys(PERSONALITIES.writer));

class Bot extends BotActions {
  constructor(api, zineId, name, client) {
    super(name, 'auto-');
    this.api = api;
    this.zine = api.zines.get(zineId);
    this.owner = client?.id; // only scripts depend on a browser
    this.peer = api.createPeer(zineId, { name, cur: client?.cur || null });
    this.me = this.peer.id;
    this.controller = new AbortController();
    this.signal = this.controller.signal;
    this.created = new Map(); // includes the article elements the simulator leaves alone
    this.createdPages = new Map();
  }

  get peers() { return this.api.peers(this.zine.id); }
  presence() {
    if (this.alive) this.peer.update({ ...this.pres, cursor: this.cursor });
  }

  // Check again after every await: people can take over, move or replace a bot's work.
  owns(page, el) {
    const record = this.created.get(el.id);
    return record?.el === el && record.page === page && record.mt === el.mt && !this.lockedByOther(el.id);
  }
  release(id) {
    this.mine.delete(id);
    this.created.delete(id);
  }
  canChangePair(pair) {
    return super.canChangePair(pair) && pair.every((id) => {
      const page = this.page(id);
      return this.createdPages.get(id) === page && page.elements.every((el) => this.owns(page, el));
    });
  }
  canRemovePair(pair) { return this.canChangePair(pair); }

  op(op) {
    this.signal.throwIfAborted();
    const apply = () => this.api.apply(this.zine.id, op);
    if (op.t === 'page.add') {
      apply();
      this.createdPages.set(op.id, this.page(op.id));
      return;
    }
    if (op.t === 'page.move' || op.t === 'page.remove') {
      const page = this.page(op.id);
      if (!page || this.index(op.id) < 2 || this.createdPages.get(op.id) !== page) return;
      if (op.t === 'page.remove') {
        if (!page.elements.every((el) => this.owns(page, el))) return;
        for (const el of page.elements) this.release(el.id);
        this.createdPages.delete(op.id);
      }
      apply();
      return;
    }
    const page = this.page(op.page);
    if (!page || this.index(op.page) < 2) return;
    if (op.t === 'el.add') {
      const { el } = apply();
      this.created.set(el.id, { el, page, mt: el.mt });
      return;
    }
    const el = page.elements.find((e) => e.id === op.id);
    if (!el || !this.owns(page, el)) return this.release(op.id);
    if (op.t === 'el.transfer' && this.index(op.to) < 2) return;
    apply();
    if (op.t === 'el.remove') this.release(el.id);
    else this.created.set(el.id, { el, page: op.to ? this.page(op.to) : page, mt: el.mt });
  }

  async stamp(value) {
    const { x, y, page: number = 1, shape, text } = value || {};
    const { w, h } = FORMATS[this.zine.format];
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > w || y > h)
      throw new Error('Use x and y within the page, in mm.');
    if (!Number.isInteger(number) || number < 1 || number > this.pages().length - 2)
      throw new Error('Choose an inside page from 1 to pages.');
    if (text !== undefined && (typeof text !== 'string' || text.length > 80 || shape !== undefined))
      throw new Error('Use either text (up to 80 characters) or shape.');
    if (shape !== undefined && !['rect', 'ellipse', 'burst', 'line'].includes(shape)) throw new Error('Unknown shape.');
    const page = this.pages()[number + 1];
    this.goTo(page.id);
    await this.glide(page.id, x, y);
    if (shape === undefined && text === undefined) return;
    if (this.mine.size >= 8) {
      const first = this.own()[0];
      if (first) this.op({ t: 'el.remove', page: first.page.id, id: first.el.id });
    }
    const props = shape ? { shape, fill: '#000000' } : { text, size: 7 };
    this.addEl(page, { type: shape ? 'shape' : 'text', x, y, w: shape ? 8 : 32, h: shape ? 8 : 16, props });
  }

  async act(name, arg) {
    if (name === 'sleep') {
      if (!Number.isFinite(arg) || arg < 0 || arg > 60000) throw new Error('Sleep must be 0–60000 ms.');
      return this.sleep(Math.max(100, arg));
    }
    if (name === 'write' && (typeof arg !== 'string' || !arg.length || arg.length > 500)) throw new Error('Write 1–500 characters.');
    if (name !== 'write' && name !== 'stamp' && !actions.has(name)) throw new Error('Unknown bot action.');
    // Bound even actions with nothing to do, such as moving the only spread.
    await this.sleep(150);
    if (this.pages().length === 2 && name !== 'addSpread' && name !== 'idle') {
      this.addPair(['auto-' + newId(), 'auto-' + newId()], this.pages()[1].id);
    }
    if (name === 'write') await this.addText(arg);
    else if (name === 'stamp') await this.stamp(arg);
    else await this[name]();
  }

  stop() {
    this.alive = false;
    this.controller.abort();
    this.peer.leave();
    for (const { page, el } of this.created.values()) {
      if (this.index(page.id) >= 2 && this.page(page.id) === page && page.elements.includes(el) && this.owns(page, el)) {
        this.api.apply(this.zine.id, { t: 'el.remove', page: page.id, id: el.id });
      }
    }
  }

  clearSpreads() {
    for (const pair of this.ownSpreads()) {
      if (!this.canRemovePair(pair)) continue;
      for (const id of pair) this.api.apply(this.zine.id, { t: 'page.remove', id });
    }
  }
}

export default function (api) {
  const active = new Set();
  const group = (zineId) => [...active].filter((b) => b.zine.id === zineId && !b.owner);
  const script = (zineId) => [...active].find((b) => b.zine.id === zineId && b.owner);
  const status = (zineId) => ({
    count: group(zineId).length, max: MAX_BOTS, script: script(zineId)?.name || null,
  });
  const announce = (zineId) => api.broadcast(zineId, status(zineId));

  function spawn(zineId, client) {
    const name = freeName(new Set([...active].map((b) => b.name)));
    if (!name) return null;
    const bot = new Bot(api, zineId, name, client);
    active.add(bot);
    return bot;
  }

  function stop(bots) {
    // Bots may share a spread. Clear their objects before checking whether the pair is empty.
    for (const bot of bots) {
      active.delete(bot);
      bot.stop();
    }
    for (const bot of bots) bot.clearSpreads();
  }

  function manage(zineId, command) {
    const current = group(zineId);
    if (command === 'stop') stop(current);
    if (command === 'remove' && current.length > 1) stop([current.at(-1)]);
    const add = command === 'start' && !current.length ? 10 : command === 'add' ? 1 : 0;
    for (let i = 0; i < add; i++) {
      const bot = spawn(zineId);
      if (!bot) break;
      if (i % 3 === 2) bot.setAway(true);
      bot.sleep(i * 450).then(() => bot.run()).catch((e) => {
        if (!bot.alive) return;
        api.log(`${bot.name} stopped: ${e.message}`);
        stop([bot]);
        announce(zineId);
      });
    }
    announce(zineId);
  }

  api.on('message', async (zineId, msg, client) => {
    const { id, reply } = client;
    if (client.admin !== true) return reply({ error: 'Bot controls are local only.' });
    if (msg?.action === 'status') return reply(status(zineId));
    if (msg?.action === 'group') return manage(zineId, msg.command);
    const bot = script(zineId);
    if (msg?.action === 'start') {
      if (bot) return reply({ error: 'A script is already running.' });
      const runner = spawn(zineId, client);
      if (!runner) return reply({ error: 'Stop a bot first (24 maximum).' });
      announce(zineId);
      return reply({ started: true, name: runner.name });
    }
    if (!bot || bot.owner !== id) return;
    if (msg?.action === 'stop') {
      stop([bot]);
      return announce(zineId);
    }
    if (msg?.action !== 'call' || bot.busy) return;
    bot.busy = true;
    try {
      await bot.act(msg.name, msg.arg);
      if (bot.alive) reply({ done: true });
    } catch (e) {
      if (!bot.alive) return;
      stop([bot]);
      announce(zineId);
      reply({ error: e.message });
    } finally {
      bot.busy = false;
    }
  });
  api.on('op', (zineId, op, meta) => {
    if (meta.plugin === api.name || !op.id) return;
    for (const bot of active) {
      if (bot.zine.id !== zineId) continue;
      if (op.t.startsWith('el.')) bot.release(op.id);
      if (op.t === 'page.remove' || op.t === 'page.move') {
        bot.createdPages.delete(op.id);
        if (op.t === 'page.remove') {
          for (const [id, { page }] of bot.created) if (page.id === op.id) bot.release(id);
        }
      }
    }
  });
  api.on('disconnect', (zineId, { id }) => {
    const bot = script(zineId);
    if (bot?.owner !== id) return;
    stop([bot]);
    announce(zineId);
  });
  return () => stop([...active]);
}
