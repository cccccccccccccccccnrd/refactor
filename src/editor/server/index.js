// refactor — multiplayer A6 zine editor.
//
//   PORT=8040            port to listen on
//   HOST=0.0.0.0         interface
//   DATA_DIR=./data      zines, uploads, printed PDFs
//   REFACTOR_KEY=secret  optional: require ?key=secret once (stored as cookie). Recommended on congress wifi.
//   PRINTER / PRINT / LP_OPTIONS / CHROME_PATH   see server/print.js

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Store, FORMATS, MAX_PAGES, newId } from './store.js';
import { coverIds, touchesCover } from '../public/core.js';
import { PluginHost } from './plugins.js';
import { Printer } from './print.js';
import { startButton } from './button.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8040);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PLUGIN_DIR = path.join(ROOT, 'plugins');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const KEY = process.env.REFACTOR_KEY || process.env.ZINE_KEY || ''; // ZINE_KEY: old name, still read
const MAX_UPLOAD = 20 * 1024 * 1024;

const store = new Store(DATA_DIR);
const rooms = new Map(); // zineId -> Set<client>

// the cover lock (on by default): the admin can switch it off, so anyone can change the cover alone. Kept in data/settings.json
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
let serverSettings = { coverLocked: true };
try { serverSettings = { ...serverSettings, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) }; } catch { /* defaults */ }
const saveSettings = () => fs.writeFile(SETTINGS_FILE, JSON.stringify(serverSettings), () => {});

function broadcast(zineId, msg, except) {
  const data = JSON.stringify(msg);
  for (const c of rooms.get(zineId) || []) {
    if (c !== except && c.ws?.readyState === 1) c.ws.send(data);
  }
}

// --- the print log (for the panel): every press of the button, kept in data/prints.json
const PRINT_LOG = path.join(DATA_DIR, 'prints.json');
let printLog = [];
try { printLog = JSON.parse(fs.readFileSync(PRINT_LOG, 'utf8')); } catch { /* none yet */ }
// every print gets a number, counted for good (the log above keeps only the last 500)
const PRINT_COUNT = path.join(DATA_DIR, 'print-count.json');
let printCount = printLog.length;
try { printCount = Math.max(printCount, JSON.parse(fs.readFileSync(PRINT_COUNT, 'utf8')).n | 0); } catch { /* none yet */ }

// the software build, printed on the back of the cover: the version and a short hash of the code
const BUILD = (() => {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const hash = crypto.createHash('sha1');
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (f.name === 'node_modules' || f.name.startsWith('.')) continue;
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (f.isFile()) { hash.update(path.relative(ROOT, p)); hash.update(fs.readFileSync(p)); }
    }
  };
  for (const d of ['public', 'plugins', 'server', 'scripts']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  return `refactor ${version} build ${hash.digest('hex').slice(0, 7)}`;
})();

/** Renders the zine to a PDF and, if a printer is set up, prints it. Tells everyone in the editor. */
async function printZine({ print = true, by = 'button' } = {}) {
  const z = store.list().find((x) => !x.archived) || store.list()[0];
  if (!z) throw new Error('no zine');
  const copies = Number(process.env.PRINT_COPIES) || 1;
  const no = ++printCount;
  fs.writeFileSync(PRINT_COUNT, JSON.stringify({ n: printCount }));
  const format = store.get(z.id).format;
  const job = await printer.submit({ zineId: z.id, format, copies, print, by, no, at: Math.floor(Date.now() / 1000) });
  const booklet = printer.layout === 'booklet';
  const entry = { no, at: Date.now(), by: job.by, printed: job.print, pages: z.pages, sheets: booklet ? Math.ceil(Math.max(4, z.pages) / 4) * copies : z.pages * copies, zines: booklet ? (format === 'A7' ? 4 : 2) * copies : copies };
  printLog.push(entry);
  printLog = printLog.slice(-500);
  fs.writeFile(PRINT_LOG, JSON.stringify(printLog), () => {});
  broadcast(z.id, { t: 'printed', ...entry });
  return job;
}

// --- recent activity per zine (for the panel's feed): who did what, rapid edits of one thing folded together
const activity = new Map(); // zineId -> [{ at, by, t, page, id, type, n }]
function logActivity(zineId, op, name) {
  if (!name) return;
  const list = activity.get(zineId) || [];
  activity.set(zineId, list);
  const id = op.id || op.el?.id || null;
  const z = store.get(zineId);
  const el = id && z?.pages.flatMap((p) => p.elements).find((e) => e.id === id);
  const now = Date.now();
  // the same person doing the same thing to the same thing again within 20 s is one entry, even when
  // someone else's changes came in between
  const i = list.findLastIndex((a, k) => k >= list.length - 12 && a.by === name && a.t === op.t && a.id === id && now - a.at < 20000);
  if (i >= 0) {
    const [a] = list.splice(i, 1);
    a.at = now;
    a.n++;
    list.push(a);
    return;
  }
  list.push({ at: now, by: name, t: op.t, page: op.page || op.id || null, id, type: el?.type || op.el?.type || null, n: 1, format: op.format });
  if (list.length > 200) list.splice(0, list.length - 200);
}

function apply(zineId, op, meta = {}) {
  const out = store.apply(zineId, op, { name: meta.name });
  logActivity(zineId, out, meta.name);
  broadcast(zineId, { t: 'op', op: out, from: meta.from ?? null, seq: meta.seq ?? null, name: meta.name ?? null });
  plugins.hook('op', zineId, out, meta);
  return out;
}

const plugins = new PluginHost(PLUGIN_DIR, {
  store, broadcast, apply, dataDir: DATA_DIR, send, serveFile, createPeer,
  restore(id, snapshot) {
    const zine = store.restore(id, snapshot);
    plugins.hook('reset', id);
    broadcast(id, { t: 'reset', zine });
  },
  peers: (zineId) => new Map(Array.from(rooms.get(zineId) || [], (c) => [c.id, c.presence])),
});
await plugins.loadAll();
plugins.watch();
plugins.on('reload', () => {
  for (const id of rooms.keys()) broadcast(id, { t: 'plugins', version: plugins.version });
});

const printer = new Printer({ dataDir: DATA_DIR, port: PORT, plugins });

// ---------------------------------------------------------------------------
// HTTP

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
};
const IMAGE_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp' };

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function serveFile(res, base, rel, { cache = false, name = null } = {}) {
  const file = path.resolve(base, '.' + path.posix.normalize('/' + rel));
  if (!file.startsWith(base + path.sep)) return send(res, 403, { error: 'forbidden' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': cache ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
      // shown in the browser, saved under this name
      ...(name ? { 'content-disposition': `inline; filename="${name}"` } : {}),
    });
    fs.createReadStream(file).pipe(res);
  });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const readJson = async (req) => JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8') || '{}');

// The box itself. Behind a reverse proxy on the box (Caddy, see src/host) every request comes from localhost:
// one the proxy passed on carries its X-Forwarded-For / Forwarded header, and is someone else's.
const isLocal = (req) =>
  ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
  !req.headers['x-forwarded-for'] && !req.headers.forwarded;
// Only a direct local editor can change the cover lock. Never trust a display name.
function isAdmin(req) {
  const { host, origin } = req.headers;
  return isLocal(req) && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
    && (!origin || origin === `http://${host}` || origin === `https://${host}`);
}
const cookieKey = (req) => /(?:^|;\s*)zine_key=([^;]+)/.exec(req.headers.cookie || '')?.[1];
const keyOk = (a) => a && a.length === KEY.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(KEY));

function authorized(req, url) {
  if (isLocal(req)) return true; // the print box itself
  if (!KEY) return true;
  return keyOk(cookieKey(req)) || keyOk(url.searchParams.get('key'));
}

function requestUrl(req) {
  try { return new URL(req.url, 'http://x'); }
  catch { return null; }
}

const server = http.createServer(async (req, res) => {
  const url = requestUrl(req);
  if (!url) return send(res, 400, { error: 'Invalid URL' });
  const p = url.pathname;
  try {
    if (!authorized(req, url)) {
      return send(res, 401, '<!doctype html><meta name=viewport content="width=device-width"><body style="font:16px monospace;padding:2em">Ask the refactor crew for the link with the key.</body>', 'text/html; charset=utf-8');
    }
    if (KEY && url.searchParams.get('key') && keyOk(url.searchParams.get('key'))) {
      res.setHeader('set-cookie', `zine_key=${KEY}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
    }

    // --- API
    if (p === '/api/status') {
      const z = store.list().find((item) => !item.archived) || store.list()[0];
      const name = store.get(z.id).format || 'A6';
      return send(res, 200, { page: { ...FORMATS[name], name }, print: printer.status(), plugins: plugins.manifest().plugins.length, build: BUILD, nextPrint: printCount + 1 });
    }
    if (p === '/api/plugins') return send(res, 200, plugins.manifest());

    if (p === '/api/zines' && req.method === 'GET') return send(res, 200, store.list());
    // for the panel: recent activity, the print log and how printing is set up
    if (p === '/api/panel' && req.method === 'GET') {
      const z = store.list().find((x) => !x.archived) || store.list()[0];
      return send(res, 200, { activity: (z && activity.get(z.id)) || [], prints: printLog.slice(-50), printer: printer.status(), copies: Number(process.env.PRINT_COPIES) || 1, maxPages: MAX_PAGES, coverLocked: serverSettings.coverLocked });
    }
    if (p === '/api/cover' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 403, { error: 'cover controls are local only' });
      const body = await readJson(req);
      if (typeof body.locked !== 'boolean') return send(res, 400, { error: 'expected locked' });
      serverSettings.coverLocked = body.locked;
      saveSettings();
      for (const id of rooms.keys()) broadcast(id, { t: 'cover', locked: body.locked });
      return send(res, 200, { locked: body.locked });
    }
    let m;
    if ((m = /^\/api\/zines\/([\w-]+)$/.exec(p)) && req.method === 'GET') {
      const z = store.get(m[1]);
      return z ? send(res, 200, z) : send(res, 404, { error: 'no such zine' });
    }
    // the print file without printing it: the PDF exactly as it would go to the printer (the panel's File button)
    // the name is in the URL, since that's what the browser's PDF viewer shows: /api/pdf/<zine>/refactor-<unix time>.pdf
    if ((m = /^\/api\/pdf\/([\w-]+)\.pdf$/.exec(p)) && req.method === 'GET') {
      res.writeHead(302, { location: `/api/pdf/${m[1]}/refactor-${Math.floor(Date.now() / 1000)}.pdf` });
      return res.end();
    }
    if ((m = /^\/api\/pdf\/([\w-]+)\/(refactor-\d+\.pdf)$/.exec(p)) && req.method === 'GET') {
      const z = store.get(m[1]);
      if (!z) return send(res, 404, { error: 'no such zine' });
      try {
        const file = await printer.preview(z);
        return serveFile(res, printer.outDir, path.relative(printer.outDir, file), { name: m[2] });
      } catch (e) {
        console.warn(`[print] preview: ${e.message}`);
        return send(res, 503, { error: e.message });
      }
    }
    // Printing is a hardware thing: only the print box itself may start it (its button, or `npm run print` on it).
    // Browsers on the network get a 403. Body (optional): { print: false } renders the PDF only.
    if (p === '/api/print' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'printing is done with the button on the print box' });
      const body = await readJson(req);
      const job = await printZine({ print: body.print !== false, by: 'button' });
      return send(res, 200, { pdf: `/prints/${path.basename(job.pdf)}`, printed: job.print, lp: job.lpOutput || null });
    }
    if (p === '/api/upload' && req.method === 'POST') {
      const type = (req.headers['content-type'] || '').split(';')[0].trim();
      const ext = IMAGE_EXT[type];
      if (!ext) return send(res, 415, { error: 'only jpeg, png, gif, webp' });
      const buf = await readBody(req, MAX_UPLOAD);
      const name = `${Date.now().toString(36)}-${newId(10)}${ext}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
      return send(res, 201, { url: `/uploads/${name}` });
    }
    const route = plugins.findRoute(req.method, p);
    if (route) return await route.handler(req, res, url);
    if (p.startsWith('/api/p/')) return send(res, 404, { error: 'no such plugin route' });

    // --- files
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
    if (p.startsWith('/uploads/')) return serveFile(res, UPLOAD_DIR, p.slice(9), { cache: true });
    if (p.startsWith('/prints/')) return serveFile(res, printer.outDir, p.slice(8));
    if (p.startsWith('/plugins/')) {
      // never serve server-side plugin code
      if (/(^|\/)(server\.js|\.)/.test(p.slice(9))) return send(res, 404, { error: 'not found' });
      return serveFile(res, PLUGIN_DIR, p.slice(9));
    }
    // the panel floats over the editor now; keep old links working
    if (p === '/panel') {
      res.writeHead(302, { location: '/#panel' });
      return res.end();
    }
    return serveFile(res, PUBLIC_DIR, p === '/' ? 'index.html' : p.slice(1));
  } catch (e) {
    if (!res.headersSent) send(res, e.status || 400, { error: e.message });
    else res.destroy();
  }
});

// ---------------------------------------------------------------------------
// WebSocket: /ws?zine=<id>

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

server.on('upgrade', (req, socket, head) => {
  const url = requestUrl(req);
  if (!url) return socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  if (url.pathname !== '/ws' || !authorized(req, url) || !store.get(url.searchParams.get('zine'))) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => connect(ws, url.searchParams.get('zine'), req));
});

function join(zineId, ws) {
  const client = { id: newId(12), ws, presence: {} };
  if (!rooms.has(zineId)) rooms.set(zineId, new Set());
  const room = rooms.get(zineId);
  room.add(client);
  const update = (p) => {
    Object.assign(client.presence, p);
    broadcast(zineId, { t: 'presence', id: client.id, p }, client);
  };
  const leave = () => {
    if (!room.delete(client)) return;
    if (room.size === 0) rooms.delete(zineId);
    broadcast(zineId, { t: 'leave', id: client.id });
  };
  return { client, room, update, leave };
}

function createPeer(zineId, presence) {
  const { client, update, leave } = join(zineId);
  update({ ...presence, virtual: true });
  return { id: client.id, update, leave };
}

function connect(ws, zineId, req) {
  const { client, room, update, leave } = join(zineId, ws);
  const admin = isAdmin(req);
  const info = () => ({ ...client.presence, id: client.id, admin });

  ws.send(
    JSON.stringify({
      t: 'hello',
      id: client.id, admin,
      zine: store.get(zineId),
      peers: [...room].filter((c) => c !== client).map((c) => ({ id: c.id, ...c.presence })),
      plugins: plugins.version,
      print: printer.status(),
      build: BUILD,
      nextPrint: printCount + 1,
      coverLocked: serverSettings.coverLocked,
    }),
  );

  plugins.hook('connect', zineId, info());
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));

  ws.on('message', (raw) => {
    if (shuttingDown) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    // Ignore edits and bot commands still in flight from before a shared restore.
    if ((msg.t === 'op' || msg.t === 'plugin') && msg.epoch !== store.get(zineId).epoch) return;
    switch (msg.t) {
      case 'op':
        try {
          // the cover takes two: a change to it needs the sender to be dragging, or someone else on the cover
          // (the editor puts a drop back when nobody else was dragging there too)
          const z = store.get(zineId);
          if (serverSettings.coverLocked && z && msg.op && touchesCover(z, msg.op) && !client.presence.drag) {
            const cover = coverIds(z);
            const company = [...(rooms.get(zineId) || [])].some((c) => c.ws && c !== client && !c.presence.away && cover.includes(c.presence.cursor?.page));
            if (!company) throw new Error('the cover is locked: it takes two');
          }
          apply(zineId, msg.op, { from: client.id, seq: msg.seq, name: client.presence.name });
        } catch (e) {
          // reject and resync this client with the truth
          ws.send(JSON.stringify({ t: 'nack', seq: msg.seq, error: e.message, zine: store.get(zineId) }));
        }
        break;
      case 'presence': {
        const pr = msg.p && typeof msg.p === 'object' ? msg.p : {};
        // keep presence small and boring
        const clean = {};
        for (const k of ['name', 'color', 'page', 'cursor', 'sel', 'editing', 'view', 'away', 'drag']) if (k in pr) clean[k] = pr[k];
        if ('away' in clean) clean.away = clean.away === true;
        if ('drag' in clean) clean.drag = clean.drag === true;
        const fieldsChanged = plugins.cleanPresence(pr, clean, client.presence);
        if (typeof clean.name === 'string') clean.name = clean.name.slice(0, 32);
        if (JSON.stringify(clean).length > 2000) break;
        const renamed = 'name' in clean && clean.name !== client.presence.name;
        update(clean);
        if (renamed || fieldsChanged) plugins.hook('presence', zineId, info());
        break;
      }
      case 'plugin':
        if (typeof msg.plugin === 'string') plugins.hookMessage(zineId, msg.plugin, msg.data, {
          ...info(),
          reply(data) {
            if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'plugin', plugin: msg.plugin, data }));
          },
        });
        break;
    }
  });

  ws.on('close', () => {
    leave();
    plugins.hook('disconnect', zineId, info());
  });
}

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 20000).unref();

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close();
  await plugins.close();
  store.flush();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// the print box's hardware button (see server/button.js)
startButton({
  device: process.env.BUTTON_DEVICE,
  key: process.env.BUTTON_KEY,
  onPress: () => printZine().then(
    (job) => console.log(`[button] ${job.print ? 'printed' : 'rendered'} ${job.pdf}`),
    (e) => console.error(`[button] print failed: ${e.message}`),
  ),
});

server.listen(PORT, HOST, () => {
  console.log(`\n  refactor  →  http://localhost:${PORT}${KEY ? `/?key=${KEY}` : ''}\n`);
});
