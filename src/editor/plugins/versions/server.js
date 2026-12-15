import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';

const LIMIT = 120;
const BATCH = 3;
const QUIET = 1500;

export default function versions(api) {
  const histories = new Map();

  function open(id) {
    const dir = path.join(api.dataDir, 'versions', id);
    fs.mkdirSync(dir, { recursive: true });
    const entries = [];
    for (const file of fs.readdirSync(dir)) {
      const match = /^(\d+)-(\d+)\.json\.gz$/.exec(file);
      if (match) entries.push({ n: Number(match[1]), at: Number(match[2]) });
    }
    entries.sort((a, b) => a.n - b.n);
    const file = ({ n, at }) => path.join(dir, `${n}-${at}.json.gz`);
    const read = entry => gunzipSync(fs.readFileSync(file(entry))).toString();
    let changes = 0, first = 0, last = 0, group, timer;
    const list = () => ({ entries, dirty: changes > 0 });
    const announce = () => api.broadcast(id, list());

    function save() {
      clearTimeout(timer);
      timer = null;
      const doc = api.zines.get(id);
      // A spread is two separate operations. Never checkpoint half of it.
      if (!doc.pages.length || doc.pages.length % 2) throw new Error('Waiting for a complete spread');
      const entry = { n: (entries.at(-1)?.n || 0) + 1, at: Date.now() };
      const target = file(entry);
      fs.writeFileSync(target + '.tmp', gzipSync(JSON.stringify(doc), { level: 1 }));
      fs.renameSync(target + '.tmp', target);
      entries.push(entry);
      changes = 0;
      group = null;
      while (entries.length > LIMIT) {
        try { fs.unlinkSync(file(entries[0])); }
        catch (error) { api.log('Could not prune snapshot:', error.message); break; }
        entries.shift();
      }
      announce();
    }

    function checkpoint() {
      if (!changes || api.zines.get(id).pages.length % 2) return;
      try { save(); }
      catch (error) {
        api.log('Snapshot failed:', error.message);
        api.broadcast(id, { error: 'Could not save version' });
      }
    }

    function changed(op, meta) {
      const now = Date.now();
      const key = op.t === 'el.update' && `${meta.from || meta.plugin}:${op.id}`;
      if (!changes) first = now;
      if (!key || key !== group || now - last >= QUIET) changes++;
      group = key;
      last = now;
      if (!timer) announce();
      clearTimeout(timer);
      // Coalesce typing and dragging, but keep taking snapshots during sustained activity.
      const due = changes >= BATCH ? first + 1000 : now + QUIET;
      timer = setTimeout(() => { timer = null; checkpoint(); }, Math.min(due, first + 10000) - now);
    }

    function message(msg, client) {
      if (msg?.action === 'list') return client.reply(list());
      if (msg?.action !== 'preview' && msg?.action !== 'restore') return;
      if (msg.action === 'restore' && !client.admin) return client.reply({ error: 'Only the host can restore versions' });
      const entry = entries.find(item => item.n === msg.n);
      if (!entry) return client.reply({ error: 'Version no longer available' });
      const snapshot = JSON.parse(read(entry));
      if (msg.action === 'preview') return client.reply({ n: entry.n, snapshot });
      // Check the live data too: an earlier operation's hooks may still be pending.
      const latest = entries.at(-1);
      if (changes || read(latest) !== JSON.stringify(api.zines.get(id))) save();
      else if (entry === latest) return client.reply({ error: 'Already live' });
      api.restore(id, snapshot);
      changes = 1;
      checkpoint();
    }

    // Pick up edits saved just before a crash or while the plugin was disabled.
    let current = false;
    try { current = entries.length && read(entries.at(-1)) === JSON.stringify(api.zines.get(id)); }
    catch (error) { api.log('Unreadable version:', error.message); }
    if (!current) save();
    return { changed, message, close() { clearTimeout(timer); checkpoint(); } };
  }

  for (const { id } of api.zines.list()) histories.set(id, open(id));
  api.on('op', (id, op, meta) => histories.get(id)?.changed(op, meta));
  api.on('message', (id, msg, client) => {
    try { histories.get(id)?.message(msg, client); }
    catch (error) {
      api.log('Version request failed:', error.message);
      client.reply({ error: 'Could not open or restore this version' });
    }
  });
  return () => { for (const history of histories.values()) history.close(); };
}
