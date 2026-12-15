import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, emptyZine } from '../server/store.js';
import { BotActions } from '../plugins/bots/engine.js';
import { PERSONALITIES } from '../plugins/bots/personalities.js';
import bots from '../plugins/bots/server.js';

function setup(t, install = bots, Engine = BotActions) {
  const z = emptyZine();
  const hooks = {};
  const peers = new Map();
  const moves = [], ops = [];
  const sleep = t.mock.method(Engine.prototype, 'sleep', async function () { this.signal.throwIfAborted(); });
  function apply(op, meta = {}) {
    const out = applyOp(z, op);
    ops.push(out);
    hooks.op(z.id, out, meta);
    return out;
  }
  const unload = install({
    name: 'bots',
    zines: { get: () => z },
    apply: (_, op) => apply(op, { plugin: 'bots' }),
    on: (name, fn) => { hooks[name] = fn; },
    peers: () => peers,
    createPeer(_, presence) {
      const id = Symbol();
      peers.set(id, presence);
      return { id, update(p) { moves.push(p); Object.assign(presence, p); }, leave: () => peers.delete(id) };
    },
  });
  async function send(id, action, name, arg, run = 1) {
    let response;
    const client = { id, admin: id !== 'remote', name: 'cnrd', reply: (r) => { response = r; } };
    await hooks.message(z.id, { action, name, arg, run, cleanup: action === 'cleanup' ? arg : undefined }, client);
    if (response) assert.equal(response.run, run);
    return response;
  }
  const call = (name, arg) => send('a', 'call', name, arg);
  const theme = (id, cur, name = 'cnrd') => hooks.presence(z.id, { id, cur, name });
  return { z, send, peers, moves, ops, apply, sleep, call, unload, theme, reset: () => hooks.reset(z.id), disconnect: (id) => hooks.disconnect(z.id, { id }) };
}

test('each connection controls its own two bots, even with matching names and run IDs', async (t) => {
  const { send, peers, disconnect, unload, z } = setup(t);
  const start = (id, run) => send(id, 'start', null, null, run);
  for (const id of ['remote', 'a']) {
    for (const run of [1, 2]) {
      const bot = await start(id, run);
      assert.ok(bot.started);
      assert.equal(bot.name, 'cnrd bot');
      assert.equal(peers.get(bot.peerId).name, bot.name);
    }
    assert.ok((await start(id, 3)).error);
  }
  assert.equal(peers.size, 4);
  assert.equal(await send('b', 'call', 'write', 'not mine'), undefined);
  await send('b', 'stop');
  assert.equal(peers.size, 4);
  assert.ok((await send('remote', 'call', 'write', 'first')).done);
  assert.ok((await send('remote', 'call', 'write', 'second', 2)).done);
  const before = structuredClone(z.pages);
  await send('remote', 'stop');
  assert.deepEqual(z.pages, before);
  disconnect('remote');
  assert.equal(peers.size, 2);
  assert.deepEqual(z.pages, before);
  unload();
  assert.equal(peers.size, 0);
});

test('changing or resetting a cursor updates only the owner’s bots, even while idle', async (t) => {
  const { send, peers, theme, unload } = setup(t);
  const a = await send('a', 'start');
  const b = await send('a', 'start', null, null, 2);
  const other = await send('b', 'start');
  const cursors = () => [a, b, other].map(({ peerId }) => peers.get(peerId).cur);
  theme('b', 'pink');
  theme('a', 'silver', 'alex');
  const names = () => [a, b, other].map(({ peerId }) => peers.get(peerId).name);
  assert.deepEqual(names(), ['alex bot', 'alex bot', 'cnrd bot']);
  assert.deepEqual(cursors(), ['silver', 'silver', 'pink']);
  theme('a', null, '');
  assert.deepEqual(names(), ['anon bot', 'anon bot', 'cnrd bot']);
  assert.deepEqual(cursors(), [null, null, 'pink']);
  unload();
});

test('a human edit keeps a shared spread after its creator has left', async (t) => {
  const { z, send, apply, disconnect } = setup(t);
  for (const owner of ['a', 'b']) {
    await send(owner, 'start');
    await send(owner, 'cleanup', null, true);
    await send(owner, 'call', 'stamp', { x: 5, y: 5, text: owner });
  }
  disconnect('a');
  const page = z.pages[2];
  apply({ t: 'el.update', page: page.id, id: page.elements[0].id, patch: { props: { text: 'keep' } } });
  disconnect('b');
  assert.equal(z.pages.length, 4);
  assert.equal(z.pages[2].elements[0].props.text, 'keep');
});

test('cleanup is per run, owner-only and reversible', async (t) => {
  const { z, send, disconnect } = setup(t);
  for (const run of [1, 2]) {
    await send('a', 'start', null, null, run);
    await send('a', 'call', 'stamp', { x: 1, y: 1, text: String(run) }, run);
    await send('a', 'cleanup', null, true, run);
  }
  await send('a', 'cleanup', null, false, 2);
  await send('b', 'cleanup', null, true, 2);
  disconnect('a');
  assert.equal(z.pages.length, 4);
  assert.deepEqual(z.pages[2].elements.map(el => el.props.text), ['2']);
});

test('a shared restore stops even cleanup-enabled bots without mutating the document', async t => {
  const { send, call, reset, peers, ops } = setup(t);
  await send('a', 'start');
  await send('a', 'cleanup', null, true);
  await call('stamp', { x: 2, y: 1, text: 'keep' });
  ops.length = 0;
  reset();
  assert.equal(peers.size, 0);
  assert.deepEqual(ops, []);
});

test('opt-in cleanup removes empty pairs after the last sharing bot stops', async (t) => {
  const { z, send } = setup(t);
  for (const owner of ['a', 'b']) {
    await send(owner, 'start');
    await send(owner, 'cleanup', null, true);
    await send(owner, 'call', 'stamp', { x: 1, y: 1, text: owner });
  }
  await send('a', 'stop');
  assert.equal(z.pages.length, 4);
  await send('b', 'stop');
  assert.equal(z.pages.length, 2);
});

test('the shared bot count remains bounded even with identical names and releases slots on disconnect', async (t) => {
  const { send, peers, disconnect, unload } = setup(t);
  for (let i = 0; i < 24; i++) assert.ok((await send(i, 'start')).started);
  assert.equal(peers.size, 24);
  assert.ok([...peers.values()].every(p => p.name === 'cnrd bot'));
  assert.ok((await send(24, 'start')).error);
  disconnect(0);
  assert.ok((await send(24, 'start')).started);
  unload();
});

test('glide, live typing and dragging preserve work on unload', async (t) => {
  const { z, send, call, moves, ops, apply, unload } = setup(t);
  await send('a', 'start');
  assert.ok((await call('write', 'hello')).done);
  const page = z.pages.find((p) => p.elements.length);
  assert.ok(z.pages.indexOf(page) >= 2);
  const [el] = page.elements;
  assert.equal(el.props.text, 'hello');
  assert.ok(moves.filter((m) => m.cursor).length > 10);
  assert.ok(moves.some((m) => m.editing === el.id && m.sel === el.id));
  assert.ok(ops.some((op) => op.patch?.props?.text === 'hel'));
  assert.ok((await call('drag')).done);
  assert.equal(ops.filter((op) => op.patch?.x !== undefined).length, 20);
  apply({ t: 'el.update', page: page.id, id: el.id, patch: { props: { text: 'keep' } } });
  assert.ok((await call('addImage')).done);
  assert.ok((await call('addShape')).done);
  const before = structuredClone(z.pages);
  unload();
  assert.deepEqual(z.pages, before);
  assert.equal(el.props.text, 'keep');
});

test('actions are allowlisted, bounded and do not accept raw targets', async (t) => {
  const { z, send, call, peers } = setup(t);
  await send('a', 'start');
  for (let x = 0; x < 10; x++) assert.ok((await call('stamp', { x, y: 1, shape: 'burst' })).done);
  assert.deepEqual(z.pages[2].elements.map(el => el.x), [0, 1, 2, 3, 4, 5, 6, 7]);
  for (const name of ['addShape', 'addText', 'addImage', 'addShape']) assert.ok((await call(name)).done);
  const before = structuredClone(z.pages);
  assert.equal(before.flatMap(p => p.elements).length, 10);
  assert.ok((await call('op', { t: 'page.remove', id: z.pages[0].id })).error);
  assert.equal(peers.size, 0);
  assert.deepEqual(z.pages, before);
  await send('a', 'start');
  for (const name of ['remove', 'removeSpread']) {
    assert.ok((await call(name)).done);
    assert.deepEqual(z.pages, before);
    assert.equal(peers.size, 1);
  }
  assert.ok((await call('write', 'x'.repeat(501))).error);
});

test('a hot reload uses the new engine and action weights at the object limit', async (t) => {
  const { default: reloaded } = await import('../plugins/bots/server.js?v=reload');
  const { BotActions: Engine, PERSONALITIES: weights } = await import('../plugins/bots/engine.js?v=reload');
  assert.equal(weights, (await import('../plugins/bots/personalities.js?v=reload')).PERSONALITIES);
  const { call, send, peers, z } = setup(t, reloaded, Engine);
  t.mock.method(BotActions.prototype, 'addShape', () => assert.fail('cached engine'));
  await send('a', 'start');
  for (let i = 0; i < 11; i++) assert.ok((await call('addShape')).done);
  assert.equal(z.pages.flatMap(p => p.elements).length, 10);
  assert.equal(peers.size, 1);
});

test('behavior choices avoid repetition per bot without changing low-level weights', t => {
  const a = new BotActions('a'), b = new BotActions('b');
  t.mock.method(Math, 'random', () => 0.4);
  const weights = { writeArticle: 1, designLayout: 1, remove: 100, explore: 'oops' };
  assert.equal(a.choose(weights), 'writeArticle');
  assert.equal(a.choose(weights), 'designLayout');
  assert.equal(b.choose(weights), 'writeArticle');
  assert.equal(a.choose({ designLayout: 1 }), 'designLayout');
  assert.equal(a.choose({ wander: 1, look: 1 }), 'wander');
  assert.equal(a.choose({ wander: 1, look: 1 }), 'wander');
  assert.throws(() => a.choose({ removeSpread: 3, idle: 0, drag: -1 }));
});

test('writing revisits its own text after a reading pause without touching human edits', async t => {
  const { send, call, apply, z, ops, sleep } = setup(t);
  await send('a', 'start');
  // Fill the two spread slots to exercise the text routine rather than a new article spread.
  await call('stamp', { x: 1, y: 1 });
  await call('addSpread');
  ops.length = 0;
  let reading;
  sleep.mock.mockImplementation(async function (ms) {
    if (!reading && this.focus) {
      reading = this.focus;
      assert.ok(ms >= 1200 && ms <= 3200);
      apply({ t: 'el.update', page: this.pres.page, id: reading, patch: { props: { text: 'human edit' } } });
    }
  });
  assert.ok((await call('writeArticle')).done);
  assert.ok(reading);
  assert.equal(z.pages.flatMap(p => p.elements).find(el => el.id === reading).props.text, 'human edit');
  assert.equal(ops.at(-1).patch.props.text, 'human edit');
});

test('layout moves its new object, then styles it or its copy on the same page', async t => {
  const { send, call, ops, z } = setup(t);
  await send('a', 'start');
  await call('stamp', { x: 2, y: 3, text: 'leave me here' });
  ops.length = 0;
  assert.ok((await call('choose', { designLayout: 1 })).done);
  const added = ops.filter(op => op.t === 'el.add');
  assert.ok([1, 2].includes(added.length));
  const edits = ops.filter(op => op.t === 'el.update');
  assert.equal(edits.filter(op => op.id === added[0].el.id && op.patch.x != null).length, 20);
  assert.equal(edits.at(-1).id, added.at(-1).el.id);
  assert.ok(ops.every(op => op.page === added[0].page));
  assert.equal(z.pages[2].elements[0].props.text, 'leave me here');
});

test('a human taking over mid-layout cancels the remaining edits to that object', async t => {
  const { send, call, sleep, apply, z } = setup(t);
  await send('a', 'start');
  let taken;
  sleep.mock.mockImplementation(async function () {
    if (!taken && this.focus) {
      taken = this.focus;
      apply({ t: 'el.update', page: this.pres.page, id: taken, patch: { x: 7 } });
    }
  });
  assert.ok((await call('designLayout')).done);
  const objects = z.pages.flatMap(p => p.elements);
  assert.equal(objects.length, 1);
  assert.equal(objects[0].id, taken);
  assert.equal(objects[0].x, 7);
});

test('automatic bots use only the three supported personalities', () => {
  assert.deepEqual(Object.keys(PERSONALITIES).sort(), ['designer', 'lurker', 'writer']);
});

test('article spreads and human contributions stay by default', async (t) => {
  const { z, send, call, apply, unload } = setup(t);
  await send('a', 'start');
  assert.ok((await call('addSpread')).done);
  assert.ok(z.pages[2].elements.some((e) => e.props.article && e.props.text));
  const page = z.pages[3];
  apply({ t: 'el.add', page: page.id, el: { id: 'human', type: 'text', props: { text: 'mine' } } });
  assert.ok((await call('addSpread')).done);
  assert.equal(z.pages.length, 6);
  const before = structuredClone(z.pages);
  unload();
  assert.deepEqual(z.pages, before);
});

test('disconnect cancels in-flight actions without erasing partially typed work', async (t) => {
  const { send, call, z, sleep, disconnect, peers, unload } = setup(t);
  await send('a', 'start');
  let resume;
  sleep.mock.mockImplementation(async function () {
    if (this.pres.editing) await new Promise((resolve) => { resume = resolve; });
    this.signal.throwIfAborted();
  });
  const pending = call('write', 'interrupt');
  await new Promise(setImmediate);
  assert.ok(resume);
  assert.equal(await call('addShape'), undefined);
  const before = structuredClone(z.pages);
  disconnect('a');
  assert.ok((await send('b', 'start')).started);
  resume();
  await pending;
  assert.deepEqual(z.pages, before);
  assert.equal(peers.size, 1);
  unload();
});
