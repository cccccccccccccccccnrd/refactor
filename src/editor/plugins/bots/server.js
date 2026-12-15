import { FORMATS, newId } from '../../server/store.js';

// Node doesn't propagate the plugin host's reload version to relative imports.
const { BotActions, MAX_BOTS, ACTIONS } = await import('./engine.js' + new URL(import.meta.url).search);

// Only these high-level actions cross the wire. In particular, never accept an op,
// an element id, a drag target or a method name chosen from the bot's prototype.
const actions = new Set(ACTIONS);

const botName = (client) => (typeof client.name === 'string' && client.name.trim() || 'anon') + ' bot';

class Bot extends BotActions {
  constructor(api, zineId, name, client) {
    super(name, 'auto-');
    this.api = api;
    this.zine = api.zines.get(zineId);
    this.owner = client.id;
    this.peer = api.createPeer(zineId, { name, cur: client.cur || null });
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

  op(op) {
    this.signal.throwIfAborted();
    if (op.t === 'el.remove' || op.t === 'page.remove') return;
    const apply = () => this.api.apply(this.zine.id, op);
    if (op.t === 'page.add') {
      apply();
      this.createdPages.set(op.id, this.page(op.id));
      return;
    }
    if (op.t === 'page.move') {
      const page = this.page(op.id);
      if (!page || this.index(op.id) < 2 || this.createdPages.get(op.id) !== page) return;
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
    this.created.set(el.id, { el, page: op.to ? this.page(op.to) : page, mt: el.mt });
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
    if (this.mine.size >= 8) return;
    const props = shape ? { shape, fill: '#000000' } : { text, size: 7 };
    this.addEl(page, { type: shape ? 'shape' : 'text', x, y, w: shape ? 8 : 32, h: shape ? 8 : 16, props });
  }

  async act(name, arg) {
    if (name === 'choose') name = this.choose(arg);
    // Older tabs can still send retired actions. Skip them without stopping the run.
    if (name === 'remove' || name === 'removeSpread') return this.sleep(150);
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
    else await super.act(name);
  }

  stop() {
    this.alive = false;
    this.controller.abort();
    this.peer.leave();
    if (!this.cleanup) return;
    for (const { page, el } of this.created.values()) {
      if (this.index(page.id) >= 2 && this.page(page.id) === page && page.elements.includes(el) && this.owns(page, el)) {
        this.api.apply(this.zine.id, { t: 'el.remove', page: page.id, id: el.id });
      }
    }
  }
}

export default function (api) {
  const active = new Set();
  const pending = new Set();
  const owned = (id) => [...active].filter((bot) => bot.owner === id);

  function stop(bots) {
    for (const bot of bots) {
      active.delete(bot);
      bot.stop();
      if (!bot.cleanup) continue;
      for (const pair of bot.ownSpreads()) {
        const pages = pair.map((id) => bot.createdPages.get(id));
        if (pages.every(Boolean)) pending.add({ zine: bot.zine, pages });
      }
    }
    // Another bot can still be using the spread. Retry when it stops, but never remove human work.
    for (const entry of pending) {
      const { zine, pages } = entry;
      const i = zine.pages.indexOf(pages[0]);
      if (i < 2 || i % 2 || zine.pages[i + 1] !== pages[1]) {
        pending.delete(entry);
        continue;
      }
      if (pages.some((p) => p.elements.length)) {
        const botsOnly = pages.every((p) => p.elements.every((el) => [...active].some((b) => b.owns(p, el))));
        if (!botsOnly) pending.delete(entry);
        continue;
      }
      pending.delete(entry);
      for (const page of pages) api.apply(zine.id, { t: 'page.remove', id: page.id });
    }
  }

  api.on('presence', (_, client) => {
    for (const bot of owned(client.id)) {
      bot.name = botName(client);
      bot.peer.update({ name: bot.name, cur: client.cur || null });
    }
  });
  api.on('message', async (zineId, msg, client) => {
    const run = msg?.run;
    if (!Number.isSafeInteger(run)) return;
    const reply = (data) => client.reply({ run, ...data });
    const mine = owned(client.id);
    const bot = mine.find((b) => b.runId === run);
    if (msg.action === 'start') {
      if (bot || mine.length >= 2) return reply({ error: 'You can run up to two bots.' });
      if (active.size >= MAX_BOTS) return reply({ error: `All ${MAX_BOTS} bot slots are in use.` });
      const name = botName(client);
      const runner = new Bot(api, zineId, name, client);
      runner.runId = run;
      runner.cleanup = msg.cleanup === true;
      active.add(runner);
      return reply({ started: true, name, peerId: runner.me });
    }
    if (!bot) return;
    if (msg.action === 'cleanup') {
      bot.cleanup = msg.cleanup === true;
      return;
    }
    if (msg.action === 'stop') return stop([bot]);
    if (msg.action !== 'call' || bot.busy) return;
    bot.busy = true;
    try {
      await bot.act(msg.name, msg.arg);
      if (bot.alive) reply({ done: true });
    } catch (e) {
      if (!bot.alive) return;
      stop([bot]);
      reply({ error: e.message });
    } finally {
      bot.busy = false;
    }
  });
  api.on('op', (zineId, op, meta) => {
    if (meta.plugin === api.name || !op.id) return;
    if (op.t === 'page.move' || op.t === 'page.remove') {
      for (const entry of pending) if (entry.pages.some((p) => p.id === op.id)) pending.delete(entry);
    }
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
  api.on('reset', (id) => {
    for (const entry of pending) if (entry.zine.id === id) pending.delete(entry);
    const bots = [...active].filter(bot => bot.zine.id === id);
    for (const bot of bots) bot.cleanup = false;
    stop(bots);
  });
  api.on('disconnect', (_, { id }) => stop(owned(id)));
  return () => stop([...active]);
}
