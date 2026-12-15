import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Store } from '../server/store.js';
import versions from '../plugins/versions/server.js';

function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'refactor-versions-'));
  let store = new Store(dataDir);
  const [{ id }] = store.list();
  const hooks = {};
  const api = {
    dataDir, zines: store, on: (name, fn) => { hooks[name] = fn; },
    log() {}, broadcast() {}, restore: (id, doc) => store.restore(id, doc),
  };
  let close = versions(api);
  t.after(() => {
    close();
    store.flush();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  function request(action, n, admin = false) {
    let reply;
    hooks.message(id, { action, n }, { admin, reply: data => { reply = data; } });
    return reply;
  }
  return {
    request, doc: () => store.get(id), dir: path.join(dataDir, 'versions', id),
    op(op) { hooks.op(id, store.apply(id, op), { from: 'editor' }); },
    restart() {
      close();
      store.flush();
      api.zines = store = new Store(dataDir);
      close = versions(api);
    },
  };
}

test('versions persist complete spreads, preview privately and restore only for the host', async t => {
  const { request, doc, op, restart } = setup(t);
  op({ t: 'page.add', id: 'a' });
  op({ t: 'page.add', id: 'b' });
  op({ t: 'el.add', page: 'a', el: { id: 'text', type: 'text' } });
  await wait(1100);
  assert.equal(request('list').entries.length, 2);
  assert.equal(request('preview', 1).snapshot.pages.length, 2);
  assert.equal(doc().pages.length, 4);
  assert.ok(request('restore', 1).error);
  assert.ok(request('restore', '../1', true).error);
  op({ t: 'el.update', page: 'a', id: 'text', patch: { x: 27 } });
  assert.equal(request('restore', 1, true), undefined);
  assert.equal(doc().pages.length, 2);
  const epoch = doc().epoch;
  assert.ok(epoch);
  restart();
  assert.deepEqual(request('list').entries.map(e => e.n), [1, 2, 3, 4]);
  request('restore', 3, true);
  assert.equal(doc().pages[2].elements[0].x, 27);
  assert.notEqual(doc().epoch, epoch);
});

test('retention keeps 120 snapshots per zine with increasing numbers across restarts', t => {
  const { request, op, restart, dir } = setup(t);
  op({ t: 'page.add', id: 'left' });
  op({ t: 'page.add', id: 'right' });
  for (let i = 0; i < 121; i++) {
    op({ t: 'el.add', page: 'left', el: { id: 'test' + i, type: 'text' } });
    restart();
  }
  const { entries } = request('list');
  assert.equal(entries.length, 120);
  assert.equal(fs.readdirSync(dir).length, 120);
  assert.equal(entries.at(-1).n, 122);
  assert.ok(request('preview', 1).error);
});

test('a damaged snapshot or incomplete live spread cannot replace the zine', t => {
  const { request, doc, op, dir } = setup(t);
  op({ t: 'page.add', id: 'a' });
  assert.ok(request('restore', 1, true).error);
  assert.equal(doc().pages.length, 3);
  op({ t: 'page.add', id: 'b' });
  fs.writeFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'broken');
  assert.ok(request('restore', 1, true).error);
  assert.equal(doc().pages.length, 4);
});
