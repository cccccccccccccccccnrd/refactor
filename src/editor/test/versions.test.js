import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Store } from '../server/store.js';
import versions from '../plugins/versions/server.js';

async function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'refactor-versions-'));
  let store = new Store(dataDir);
  const [{ id }] = store.list();
  const hooks = {};
  const api = {
    dataDir, zines: store, on: (name, fn) => { hooks[name] = fn; },
    log() {}, broadcast() {}, restore: (id, doc) => store.restore(id, doc),
  };
  let close = await versions(api);
  t.after(async () => {
    await close();
    store.flush();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  async function request(action, n, admin = false) {
    let reply;
    await hooks.message(id, { action, n }, { admin, reply: data => { reply = data; } });
    return reply;
  }
  return {
    dataDir, request, doc: () => store.get(id), dir: path.join(dataDir, 'versions', id),
    op(op) { hooks.op(id, store.apply(id, op), { from: 'editor' }); },
    async restart() {
      await close();
      store.flush();
      api.zines = store = new Store(dataDir);
      close = await versions(api);
    },
  };
}

test('versions persist complete spreads, preview privately and restore only for the host', async t => {
  const { request, doc, op, restart } = await setup(t);
  op({ t: 'page.add', id: 'a' });
  op({ t: 'page.add', id: 'b' });
  op({ t: 'el.add', page: 'a', el: { id: 'text', type: 'text' } });
  await wait(6100);
  assert.equal((await request('list')).entries.length, 1);
  await wait(4100);
  assert.equal((await request('list')).entries.length, 2);
  assert.equal((await request('preview', 1)).snapshot.pages.length, 2);
  assert.equal(doc().pages.length, 4);
  assert.ok((await request('restore', 1)).error);
  assert.ok((await request('restore', '../1', true)).error);
  op({ t: 'el.update', page: 'a', id: 'text', patch: { x: 27 } });
  assert.equal((await request('restore', 1, true)), undefined);
  assert.equal(doc().pages.length, 2);
  const epoch = doc().epoch;
  assert.ok(epoch);
  await restart();
  assert.deepEqual((await request('list')).entries.map(e => e.n), [1, 2, 3, 4]);
  await request('restore', 3, true);
  assert.equal(doc().pages[2].elements[0].x, 27);
  assert.notEqual(doc().epoch, epoch);
});

test('two minutes of detail have no count cap, then only the last checkpoint per window survives', async t => {
  const interval = 120000;
  const start = Math.floor(Date.now() / interval) * interval;
  let now = start + interval - 2;
  t.mock.method(Date, 'now', () => now);
  const { request, op, restart, dir, doc } = await setup(t);
  op({ t: 'page.add', id: 'left' });
  op({ t: 'page.add', id: 'right' });
  // Versions 1 and 2 share a bucket; 3 starts the next. Skip two empty windows.
  for (let i = 0; i < 122; i++) {
    now = start + (i === 0 ? interval - 1 : i === 1 ? interval : 4 * interval + i);
    op({ t: 'el.add', page: 'left', el: { id: 'test' + i, type: 'text' } });
    await restart();
  }
  const { entries, more } = await request('list');
  assert.equal(more, true);
  assert.equal(entries.length, 121);
  assert.equal(entries[0].n, 3);
  assert.equal(entries.at(-1).n, 123);
  assert.equal(fs.readdirSync(dir).filter(name => name.endsWith('.gz')).length, 122);
  assert.deepEqual(await request('older', 3), { older: [{ n: 2, at: start + interval - 1 }], more: false });
  assert.ok((await request('preview', 1)).error);
  assert.equal((await request('preview', 2)).snapshot.pages[2].elements.length, 1);
  assert.equal(await request('restore', 2, true), undefined);
  assert.equal(doc().pages[2].elements.length, 1);
  assert.ok((await request('preview', 4)).snapshot);
  assert.equal(fs.readdirSync(dir).filter(name => name.endsWith('.gz')).length, 123);
  now += interval;
  await restart();
  assert.deepEqual((await request('list')).entries.map(e => e.n), [2, 3, 124]);
  assert.equal((await request('preview', 2)).snapshot.pages[2].elements.length, 1);
  assert.ok((await request('preview', 4)).error);
});

test('detail expires without another edit while the latest version stays available', async t => {
  const start = Math.floor(Date.now() / 120000) * 120000;
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const { request, op, restart } = await setup(t);
  op({ t: 'page.add', id: 'a' });
  op({ t: 'page.add', id: 'b' });
  now += 119900;
  await restart();
  assert.equal((await request('list')).entries.length, 2);
  now += 100;
  await wait(250);
  assert.deepEqual((await request('list')).entries.map(e => e.n), [2]);
});

test('scrolling previews changed pairs relative to the preceding retained version', async t => {
  const { request, op, restart } = await setup(t);
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) op({ t: 'page.add', id });
  await restart();
  for (const page of ['b', 'e']) op({ t: 'el.add', page, el: { id: 'item' + page, type: 'text' } });
  await restart();
  assert.deepEqual((await request('changes', 1)).spreads, [0]);
  assert.deepEqual((await request('changes', 2)).spreads, [2, 4]);
  assert.deepEqual((await request('changes', 3)).spreads, [2, 6]);
  assert.ok((await request('changes', 4)).error);
});

test('a damaged snapshot or incomplete live spread cannot replace the zine', async t => {
  const { request, doc, op, dir } = await setup(t);
  op({ t: 'page.add', id: 'a' });
  assert.ok((await request('restore', 1, true)).error);
  assert.equal(doc().pages.length, 3);
  op({ t: 'page.add', id: 'b' });
  fs.writeFileSync(path.join(dir, fs.readdirSync(dir).filter(name => name.endsWith('.gz'))[0]), 'broken');
  assert.ok((await request('restore', 1, true)).error);
  assert.equal(doc().pages.length, 4);
});

test('legacy zines, history and new edits share one verified PNG', async t => {
  const { dataDir, dir, request, doc, restart, op } = await setup(t);
  const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const legacy = structuredClone(doc());
  legacy.pages[0].elements.push({ id: 'legacy', type: 'image', props: { src } });
  const json = JSON.stringify(legacy);
  fs.writeFileSync(path.join(dataDir, 'zines', legacy.id + '.json'), json);
  const archive = path.join(dir, fs.readdirSync(dir).find(name => name.endsWith('.gz')));
  fs.writeFileSync(archive, gzipSync(json));
  fs.unlinkSync(path.join(dir, '.png-refs'));
  await restart();
  const url = doc().pages[0].elements[0].props.src;
  assert.match(url, /^\/uploads\/[a-f0-9]{64}\.png$/);
  assert.equal(fs.readFileSync(path.join(dataDir, url), 'base64'), src.split(',')[1]);
  assert.deepEqual((await request('preview', 1)).snapshot, doc());
  op({ t: 'page.add', id: 'left' });
  op({ t: 'page.add', id: 'right' });
  op({ t: 'el.add', page: 'left', el: { id: 'copy', type: 'image', props: { src } } });
  assert.equal(doc().pages[2].elements[0].props.src, url);
  assert.equal(fs.readdirSync(path.join(dataDir, 'uploads')).length, 1);
  await restart();
  assert.equal((await request('list')).entries.length, 2);
});

test('restore backs up edits arriving during compression', async t => {
  const { request, op } = await setup(t);
  op({ t: 'page.add', id: 'left' });
  op({ t: 'page.add', id: 'right' });
  const rename = fs.promises.rename;
  const mock = t.mock.method(fs.promises, 'rename', async (...args) => {
    mock.mock.restore();
    op({ t: 'el.add', page: 'left', el: { id: 'late', type: 'text' } });
    return rename(...args);
  });
  assert.equal(await request('restore', 1, true), undefined);
  assert.equal((await request('preview', 3)).snapshot.pages[2].elements[0].id, 'late');
});
