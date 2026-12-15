import fs from 'node:fs/promises';
import path from 'node:path';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';

const compress = promisify(gzip), decompress = promisify(gunzip);
const RECENT = 120, INTERVAL = 2 * 60 * 1000;
const bucket = entry => Math.floor(entry.at / INTERVAL);
const BATCH = 3, QUIET = 1500, MIN_INTERVAL = 5000;

async function read(file) {
  return (await decompress(await fs.readFile(file))).toString();
}

async function write(file, json) {
  const data = await compress(json, { level: 1 });
  await fs.writeFile(file + '.tmp', data);
  await fs.rename(file + '.tmp', file);
}

// Convert legacy archives one at a time, keeping their original numbers and timestamps.
// A failed migration can resume: each archive is replaced only once its PNGs exist.
async function migrate(api, dir, entries, file) {
  if (!api.zines.externalize) return; // A hot reload may precede the server upgrade.
  const marker = path.join(dir, '.png-refs');
  try { await fs.access(marker); return; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let complete = true;
  for (const entry of entries) {
    try {
      const json = await read(file(entry));
      if (!json.includes('data:image/png;base64,')) continue;
      const doc = JSON.parse(json);
      if (api.zines.externalize(doc)) await write(file(entry), JSON.stringify(doc));
    } catch (error) {
      complete = false;
      api.log('Could not migrate version', entry.n, error.message);
    }
  }
  if (complete) await fs.writeFile(marker, '');
}

// Compare by ID so inserting a spread doesn't mark every page after it as changed.
function changedSpreads(doc, previous) {
  const before = new Map(previous.map(page => [page.id, page]));
  const changed = [];
  for (let i = 0; i < doc.pages.length && changed.length < 2; i += 2) {
    if (doc.pages.slice(i, i + 2).some(page => JSON.stringify(page) !== JSON.stringify(before.get(page.id)))) changed.push(i);
  }
  if (changed.length) return changed;
  // A move or deletion only changes the sequence. Show the closest remaining pair.
  const index = previous.findIndex((page, i) => doc.pages[i]?.id !== page.id);
  return [Math.min(doc.pages.length - 2, Math.max(0, index - index % 2))];
}

export default async function versions(api) {
  const histories = new Map();

  async function open(id) {
    const dir = path.join(api.dataDir, 'versions', id);
    await fs.mkdir(dir, { recursive: true });
    const entries = [];
    for (const name of await fs.readdir(dir)) {
      const match = /^(\d+)-(\d+)\.json\.gz$/.exec(name);
      if (match) entries.push({ n: Number(match[1]), at: Number(match[2]) });
    }
    entries.sort((a, b) => a.n - b.n);
    const file = ({ n, at }) => path.join(dir, `${n}-${at}.json.gz`);
    await migrate(api, dir, entries, file);
    let changes = 0, first = 0, last = 0, group, timer, closing = false;
    // Include the newest permanent checkpoint so clients can merge their older pages.
    const list = () => ({ entries: entries.slice(-RECENT - 1), more: entries.length > RECENT + 1, dirty: changes > 0 });
    const announce = () => api.broadcast(id, list());

    // Serialize writes and restores, not editing. Compression and disk I/O run off-thread.
    let pending = Promise.resolve();
    function enqueue(work) {
      const result = pending.then(work);
      pending = result.catch(error => api.log('Version write failed:', error.message));
      return result;
    }

    function schedule() {
      clearTimeout(timer);
      if (closing || !changes) return;
      const due = changes >= BATCH ? first : Math.min(last + QUIET, first + 10000);
      const earliest = (entries.at(-1)?.at || 0) + MIN_INTERVAL;
      timer = setTimeout(() => {
        enqueue(async () => {
          if (!changes || api.zines.get(id).pages.length % 2) return;
          if (Date.now() - entries.at(-1).at < MIN_INTERVAL) return schedule();
          await save();
        }).catch(() => api.broadcast(id, { error: 'Could not save version' }));
      }, Math.max(earliest, due) - Date.now());
    }

    async function save() {
      const doc = api.zines.get(id);
      if (!doc.pages.length || doc.pages.length % 2) throw new Error('Waiting for a complete spread');
      const json = JSON.stringify(doc);
      const entry = { n: (entries.at(-1)?.n || 0) + 1, at: Date.now() };
      await write(file(entry), json);
      // Only the entry leaving the recent window can expire. Keep the last in each two-minute window.
      const i = entries.length - RECENT;
      if (i >= 0 && bucket(entries[i]) === bucket(entries[i + 1])) {
        try {
          await fs.unlink(file(entries[i]));
          entries.splice(i, 1);
        } catch (error) { api.log('Could not prune snapshot:', error.message); }
      }
      entries.push(entry);
      // Edits may have landed during compression. Keep them dirty for the next checkpoint.
      changes = JSON.stringify(api.zines.get(id)) === json ? 0 : 1;
      first = last = Date.now();
      group = null;
      schedule();
      announce();
    }

    function changed(op, meta) {
      const now = Date.now();
      const key = op.t === 'el.update' && `${meta.from || meta.plugin}:${op.id}`;
      const clean = !changes;
      if (clean) first = now;
      if (!key || key !== group || now - last >= QUIET) changes++;
      group = key;
      last = now;
      if (clean) announce();
      schedule();
    }

    async function message(msg, client) {
      if (msg?.action === 'list') return client.reply(list());
      if (msg?.action === 'older') {
        const end = entries.findLastIndex(entry => entry.n === msg.n);
        if (end < 0) return client.reply(list());
        return client.reply({ older: entries.slice(Math.max(0, end - RECENT), end), more: end > RECENT });
      }
      if (!['preview', 'changes', 'restore'].includes(msg?.action)) return;
      if (msg.action === 'restore' && !client.admin) return client.reply({ error: 'Only the host can restore versions' });
      const index = entries.findLastIndex(item => item.n === msg.n);
      const entry = entries[index], prior = entries[index - 1];
      if (!entry) return client.reply({ error: 'Version no longer available' });
      const current = api.zines.get(id);
      const snapshot = JSON.parse(await read(file(entry)));
      if (msg.action === 'preview') return client.reply({ n: entry.n, snapshot });
      if (msg.action === 'changes') {
        let previous = [];
        if (prior) {
          try { previous = JSON.parse(await read(file(prior))).pages; }
          catch (error) { api.log('Could not compare version:', error.message); }
        }
        return client.reply({ n: entry.n, snapshot, spreads: changedSpreads(snapshot, previous) });
      }
      return enqueue(async () => {
        if (closing || api.zines.get(id) !== current) return;
        const latest = entries.at(-1);
        if (!changes && await read(file(latest)) !== JSON.stringify(current)) changes = 1;
        if (!changes && entry === latest) return client.reply({ error: 'Already live' });
        // Never replace edits that arrived while their backup was being written.
        for (let tries = 0; changes && tries < 3; tries++) await save();
        if (changes) return client.reply({ error: 'Zine is changing too quickly. Try again.' });
        if (closing) return;
        api.restore(id, snapshot);
        changes = 1;
        await save();
      });
    }

    let current = false;
    try { current = entries.length && await read(file(entries.at(-1))) === JSON.stringify(api.zines.get(id)); }
    catch (error) { api.log('Unreadable version:', error.message); }
    if (!current) await save();
    return { changed, message, close() {
      closing = true;
      clearTimeout(timer);
      return enqueue(() => { if (changes && !(api.zines.get(id).pages.length % 2)) return save(); });
    } };
  }

  api.on('op', (id, op, meta) => histories.get(id)?.changed(op, meta));
  for (const { id } of api.zines.list()) histories.set(id, await open(id));
  api.on('message', async (id, msg, client) => {
    try { await histories.get(id)?.message(msg, client); }
    catch (error) {
      api.log('Version request failed:', error.message);
      client.reply({ error: 'Could not open or restore this version' });
    }
  });
  return () => Promise.all([...histories.values()].map(history => history.close()));
}
