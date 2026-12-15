import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, emptyZine } from '../server/store.js';
import { BotActions } from '../plugins/bots/engine.js';
import { PERSONALITIES } from '../plugins/bots/personalities.js';
import bots from '../plugins/bots/server.js';

function setup(t) {
  const z = emptyZine();
  const hooks = {};
  const peers = new Map();
  const moves = [], ops = [];
  const sleep = t.mock.method(BotActions.prototype, 'sleep', async function () { this.signal.throwIfAborted(); });
  function apply(op, meta = {}) {
    const out = applyOp(z, op);
    ops.push(out);
    hooks.op(z.id, out, meta);
    return out;
  }
  const unload = bots({
    name: 'bots',
    broadcast() {},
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
  async function send(id, action, name, arg) {
    let response;
    const client = { id, admin: id !== 'remote', name: 'cnrd', reply: (r) => { response = r; } };
    await hooks.message(z.id, { action, name, arg, command: name }, client);
    return response;
  }
  const call = (name, arg) => send('a', 'call', name, arg);
  return { z, send, peers, moves, ops, apply, sleep, call, unload, disconnect: (id) => hooks.disconnect(z.id, { id }) };
}

test('local controls manage a shared group, using the original names and limits', async (t) => {
  const { send, peers, disconnect, unload } = setup(t);
  t.mock.method(BotActions.prototype, 'run', async () => {});
  assert.ok((await send('remote', 'start')).error);
  assert.ok((await send('remote', 'group', 'start')).error);
  assert.equal(peers.size, 0);
  await send('a', 'group', 'start');
  disconnect('a');
  await send('remote', 'group', 'stop');
  assert.equal(peers.size, 10);
  const runner = await send('b', 'start');
  assert.ok(runner.started);
  const names = () => [...peers.values()].map((p) => p.name);
  assert.deepEqual(names().sort(), ['lilnet', 'twin', 'snuk', 'maci', 'guapi', 'emoxy', 'anti', 'gumo', 'e2', 'swamp', 'arr'].sort());
  assert.ok((await send('a', 'start')).error);
  for (let i = 0; i < 15; i++) await send('b', 'group', 'add');
  assert.equal(new Set(names()).size, 24);
  assert.equal(names().filter((n) => /(?:161|17|1337)$/.test(n)).length, 13);
  await send('b', 'group', 'remove');
  assert.equal(peers.size, 23);
  await send('b', 'group', 'stop');
  assert.deepEqual(names(), [runner.name]);
  disconnect('b');
  assert.equal(peers.size, 0);
  await send('a', 'group', 'add');
  assert.equal(peers.size, 1);
  unload();
  assert.equal(peers.size, 0);
});

test('glide, live typing, dragging and cleanup use normal document operations', async (t) => {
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
  unload();
  assert.equal(z.pages.length, 4);
  assert.deepEqual(z.pages.flatMap((p) => p.elements.map((e) => e.props.text)), ['keep']);
});

test('actions are allowlisted, bounded and do not accept raw targets', async (t) => {
  const { z, send, call, peers } = setup(t);
  await send('a', 'start');
  for (let x = 0; x < 10; x++) assert.ok((await call('stamp', { x, y: 1, shape: 'burst' })).done);
  assert.equal(z.pages[2].elements.length, 8);
  assert.ok((await call('op', { t: 'page.remove', id: z.pages[0].id })).error);
  assert.equal(peers.size, 0);
  assert.equal(z.pages.length, 2);
  await send('a', 'start');
  assert.ok((await call('write', 'x'.repeat(501))).error);
});

test('editor bots never reorder spreads, even at their spread limit', async () => {
  const bot = new BotActions('editor', 'test-');
  bot.kind = 'editor';
  assert.equal(PERSONALITIES.editor.moveSpread, 0);
  bot.ownSpreads = () => [['a', 'b'], ['c', 'd']];
  bot.moveSpread = () => assert.fail('unexpected spread move');
  bot.look = () => {};
  await bot.addSpread();
});

test('article spreads are removed in pairs unless a person contributed', async (t) => {
  const { z, send, call, apply, unload } = setup(t);
  await send('a', 'start');
  assert.ok((await call('addSpread')).done);
  assert.ok(z.pages[2].elements.some((e) => e.props.article && e.props.text));
  const page = z.pages[3];
  apply({ t: 'el.add', page: page.id, el: { id: 'human', type: 'text', props: { text: 'mine' } } });
  assert.ok((await call('addSpread')).done);
  assert.equal(z.pages.length, 6);
  assert.ok((await call('removeSpread')).done);
  assert.equal(z.pages.length, 4);
  unload();
  assert.equal(z.pages.length, 4);
  assert.deepEqual(z.pages.flatMap((p) => p.elements.map((e) => e.id)), ['human']);
});

test('disconnect cancels in-flight actions, cleans up and cannot affect a replacement', async (t) => {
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
  disconnect('a');
  assert.ok((await send('b', 'start')).started);
  resume();
  await pending;
  assert.equal(z.pages.length, 2);
  assert.equal(peers.size, 1);
  unload();
});
