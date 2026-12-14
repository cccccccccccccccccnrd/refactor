// refactor — multiplayer A6 zine editor.
//
//   PORT=8040            port to listen on
//   HOST=0.0.0.0         interface
//   DATA_DIR=./data      zines, uploads, printed PDFs
//   REFACTOR_KEY=secret  optional: require ?key=secret once (stored as cookie). Recommended on congress wifi.
//   PRINTER / PRINT / LP_OPTIONS / CHROME_PATH   see server/print.js

import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Store, PAGE, newId } from './store.js';
import { coverIds, touchesCover } from '../public/core.js';
import { PluginHost } from './plugins.js';
import { Printer } from './print.js';
import { MagRenderer } from './mag.js';
import { startButton } from './button.js';
import { CursorThemes } from './cursors.js';
import { HubAuth, loginPage } from './hub-auth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8040);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PLUGIN_DIR = path.join(ROOT, 'plugins');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const KEY = process.env.REFACTOR_KEY || process.env.ZINE_KEY || ''; // ZINE_KEY: old name, still read
const MAX_UPLOAD = 20 * 1024 * 1024;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const store = new Store(DATA_DIR);
const cursors = new CursorThemes(DATA_DIR);
const hub = new HubAuth(DATA_DIR); // sign in with the 40C3 Hub, when HUB_CLIENT_ID is set
const rooms = new Map(); // zineId -> Set<client>

// ---------------------------------------------------------------------------
// Simulation: bots (scripts/sim.mjs) started and stopped from the panel by the admin (SIM_ADMIN, by name)

const SIM_ADMIN = process.env.SIM_ADMIN || 'cnrd';
let sim = null; // { proc, bots, started, by, stopping }
// the cover lock (on by default): the admin can switch it off, so anyone can change the cover alone. Kept in data/settings.json
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
let serverSettings = { coverLocked: true };
try { serverSettings = { ...serverSettings, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) }; } catch { /* defaults */ }
const saveSettings = () => fs.writeFile(SETTINGS_FILE, JSON.stringify(serverSettings), () => {});
const simStatus = () => ({ ...(sim ? { running: true, bots: sim.bots, started: sim.started, by: sim.by, stopping: !!sim.stopping } : { running: false }), coverLocked: serverSettings.coverLocked });
const announceSim = () => { for (const id of rooms.keys()) broadcast(id, { t: 'sim', ...simStatus() }); };

function startSim(by, bots) {
  if (sim) return;
  const proc = spawn(process.execPath, [path.join(ROOT, 'scripts', 'sim.mjs'), '--url', `http://127.0.0.1:${PORT}`, '--bots', String(bots)], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: process.env,
  });
  sim = { proc, bots, started: Date.now(), by };
  proc.on('exit', () => {
    if (sim?.proc === proc) sim = null;
    announceSim();
  });
  console.log(`[sim] ${by} started ${bots} bots`);
  announceSim();
}

function stopSim() {
  if (!sim || sim.stopping) return;
  sim.stopping = true;
  sim.proc.kill('SIGINT'); // the bots tidy up what they made, then leave
  announceSim();
}

function broadcast(zineId, msg, except) {
  const data = JSON.stringify(msg);
  for (const c of rooms.get(zineId) || []) {
    if (c !== except && c.ws.readyState === 1) c.ws.send(data);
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
  const job = await printer.submit({ zineId: z.id, copies, print, by, no, at: Math.floor(Date.now() / 1000) });
  const booklet = printer.layout === 'booklet';
  const entry = { no, at: Date.now(), by: job.by, printed: job.print, pages: z.pages, sheets: booklet ? Math.ceil(Math.max(4, z.pages) / 4) * copies : z.pages * copies, zines: booklet ? (store.get(z.id)?.format === 'A7' ? 4 : 2) * copies : copies };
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

const plugins = new PluginHost(PLUGIN_DIR, { store, broadcast, apply });
await plugins.loadAll();
plugins.watch();
plugins.on('reload', () => {
  for (const id of rooms.keys()) broadcast(id, { t: 'plugins', version: plugins.version });
});

const printer = new Printer({ dataDir: DATA_DIR, port: PORT, plugins });
const mag = new MagRenderer({ dataDir: DATA_DIR, port: PORT, chrome: printer.chrome, salt: BUILD }); // pictures of the pages for magazine mode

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

function serveFile(res, base, rel, { cache = false } = {}) {
  const file = path.resolve(base, '.' + path.posix.normalize('/' + rel));
  if (!file.startsWith(base + path.sep)) return send(res, 403, { error: 'forbidden' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': st.size,
      'cache-control': cache ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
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
const cookieKey = (req) => /(?:^|;\s*)zine_key=([^;]+)/.exec(req.headers.cookie || '')?.[1];
const keyOk = (a) => a && a.length === KEY.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(KEY));

function authorized(req, url) {
  if (isLocal(req)) return true; // the print box itself (and the bots it runs)
  if (hub.enabled) return !!hub.userFor(req);
  if (!KEY) return true;
  return keyOk(cookieKey(req)) || keyOk(url.searchParams.get('key'));
}
// what the sign-in page needs before anyone is signed in
const OPEN_PATHS = /^\/(auth\/(login|callback|logout)|style\.css|fonts\/[\w.-]+|plugins\/comic-code\/files\/[\w.-]+|favicon\.\w+)$/;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (hub.enabled && OPEN_PATHS.test(p)) {
      try {
        if (p === '/auth/login') return await hub.login(req, res, url);
        if (p === '/auth/callback') return await hub.callback(req, res, url);
      } catch (e) {
        console.warn(`[auth] ${e.message}`);
        const msg = String(e.message).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
        return send(res, e.status || 502, `<!doctype html><meta name=viewport content="width=device-width"><link rel=stylesheet href=/style.css><body style="display:grid;place-items:center;min-height:100vh;overflow:auto"><p style="max-width:360px;text-align:center;line-height:1.6">${msg}<br><br><a href="/auth/login">Try again</a></p>`, 'text/html; charset=utf-8');
      }
      if (p === '/auth/logout') return hub.logout(req, res);
    } else if (hub.enabled && !authorized(req, url)) {
      if (p.startsWith('/api/') || p === '/ws') return send(res, 401, { error: 'sign in with the Hub first' });
      return send(res, 200, loginPage(p + url.search), 'text/html; charset=utf-8');
    }
    if (p === '/api/me') return send(res, 200, { auth: hub.enabled ? 'hub' : KEY ? 'key' : 'open', user: hub.userFor(req) });
    if (!hub.enabled && !authorized(req, url)) {
      return send(res, 401, '<!doctype html><meta name=viewport content="width=device-width"><body style="font:16px monospace;padding:2em">Ask the refactor crew for the link with the key.</body>', 'text/html; charset=utf-8');
    }
    if (KEY && url.searchParams.get('key') && keyOk(url.searchParams.get('key'))) {
      res.setHeader('set-cookie', `zine_key=${KEY}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
    }

    // --- API
    if (p === '/api/status') return send(res, 200, { page: PAGE, print: printer.status(), plugins: plugins.manifest().plugins.length, build: BUILD, nextPrint: printCount + 1 });
    if (p === '/api/plugins') return send(res, 200, plugins.manifest());

    if (p === '/api/zines' && req.method === 'GET') return send(res, 200, store.list());
    // cursor themes from the rw-designer.com library (see server/cursors.js)
    if (p === '/api/cursors/library' && req.method === 'GET') {
      try {
        return send(res, 200, await cursors.library({ page: Number(url.searchParams.get('page')) || 0, search: url.searchParams.get('search') || '' }));
      } catch (e) {
        return send(res, 502, { error: `cursor library not reachable: ${e.message}` });
      }
    }
    if (p === '/api/cursors/installed' && req.method === 'GET') return send(res, 200, cursors.installed());
    let cm;
    if ((cm = /^\/api\/cursors\/teaser\/([\w-]+)\.png$/.exec(p))) {
      try {
        return serveFile(res, cursors.dir, path.relative(cursors.dir, await cursors.teaser(cm[1])), { cache: true });
      } catch (e) {
        return send(res, 404, { error: e.message });
      }
    }
    if ((cm = /^\/api\/cursors\/set\/([\w-]+)$/.exec(p)) && req.method === 'GET') {
      try {
        return send(res, 200, await cursors.theme(cm[1]));
      } catch (e) {
        return send(res, 502, { error: e.message });
      }
    }
    // for the panel: recent activity, the print log and how printing is set up
    if (p === '/api/panel' && req.method === 'GET') {
      const z = store.list().find((x) => !x.archived) || store.list()[0];
      return send(res, 200, { activity: (z && activity.get(z.id)) || [], prints: printLog.slice(-50), printer: printer.status(), copies: Number(process.env.PRINT_COPIES) || 1, sim: simStatus(), simAdmin: SIM_ADMIN });
    }
    if (p === '/api/sim' && req.method === 'POST') {
      const body = await readJson(req);
      // with Hub sign-in the name is checked by the Hub; without it, it's whatever people call themselves
      const who = hub.enabled ? hub.userFor(req)?.username : body.name;
      if (who !== SIM_ADMIN) return send(res, 403, { error: 'only the admin can run the simulation' });
      body.name = who;
      if (body.action === 'start') startSim(body.name, Math.max(1, Math.min(16, Number(body.bots) || 10)));
      else if (body.action === 'stop') stopSim();
      else if (body.action === 'lock' || body.action === 'unlock') {
        serverSettings.coverLocked = body.action === 'lock';
        saveSettings();
        for (const id of rooms.keys()) broadcast(id, { t: 'cover', locked: serverSettings.coverLocked });
        announceSim();
      }
      return send(res, 200, simStatus());
    }
    let m;
    if ((m = /^\/api\/zines\/([\w-]+)$/.exec(p)) && req.method === 'GET') {
      const z = store.get(m[1]);
      return z ? send(res, 200, z) : send(res, 404, { error: 'no such zine' });
    }
    // magazine mode: how far the pages' render is ({ done, total }, or null when nothing is rendering)
    if ((m = /^\/api\/mag\/([\w-]+)\/progress$/.exec(p)) && req.method === 'GET') return send(res, 200, mag.progress.get(m[1]) || null);
    // magazine mode: every page as a picture (rendered once per version of the zine, see server/mag.js)
    if ((m = /^\/api\/mag\/([\w-]+)$/.exec(p)) && req.method === 'GET') {
      const z = store.get(m[1]);
      if (!z) return send(res, 404, { error: 'no such zine' });
      try {
        return send(res, 200, await mag.get(z));
      } catch (e) {
        console.warn(`[mag] ${e.message}`);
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
    if (p.startsWith('/api/p/')) {
      const r = plugins.findRoute(req.method, p);
      if (r) return await r.handler(req, res, url);
      return send(res, 404, { error: 'no such plugin route' });
    }

    // --- files
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
    if (p.startsWith('/uploads/')) return serveFile(res, UPLOAD_DIR, p.slice(9), { cache: true });
    if (p.startsWith('/prints/')) return serveFile(res, printer.outDir, p.slice(8));
    if (p.startsWith('/api/mag/files/')) return serveFile(res, mag.dir, p.slice(15), { cache: true });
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
    if (p.startsWith('/cursor-themes/')) return serveFile(res, cursors.dir, p.slice(15), { cache: true });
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
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws' || !authorized(req, url) || !store.get(url.searchParams.get('zine'))) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => connect(ws, url.searchParams.get('zine'), req));
});

function connect(ws, zineId, req) {
  const client = { id: newId(6), ws, zineId, presence: {}, user: hub.userFor(req) };
  if (!rooms.has(zineId)) rooms.set(zineId, new Set());
  const room = rooms.get(zineId);
  room.add(client);

  ws.send(
    JSON.stringify({
      t: 'hello',
      id: client.id,
      zine: store.get(zineId),
      peers: [...room].filter((c) => c !== client).map((c) => ({ id: c.id, ...c.presence })),
      plugins: plugins.version,
      print: printer.status(),
      build: BUILD,
      nextPrint: printCount + 1,
      coverLocked: serverSettings.coverLocked,
    }),
  );

  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    switch (msg.t) {
      case 'op':
        try {
          // the cover takes two: a change to it needs the sender to be dragging, or someone else on the cover
          // (the editor puts a drop back when nobody else was dragging there too)
          const z = store.get(zineId);
          if (serverSettings.coverLocked && z && msg.op && touchesCover(z, msg.op) && !client.presence.drag) {
            const cover = coverIds(z);
            const company = [...(rooms.get(zineId) || [])].some((c) => c !== client && !c.presence.away && cover.includes(c.presence.cursor?.page));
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
        for (const k of ['name', 'color', 'page', 'cursor', 'sel', 'editing', 'view', 'cur', 'away', 'drag']) if (k in pr) clean[k] = pr[k];
        if ('away' in clean) clean.away = clean.away === true;
        if ('drag' in clean) clean.drag = clean.drag === true;
        if ('cur' in clean && !(typeof clean.cur === 'string' && /^[\w-]{1,80}$/.test(clean.cur))) clean.cur = null;
        if (client.user) clean.name = client.user.username; // signed in with the Hub: that's who they are
        if (typeof clean.name === 'string') clean.name = clean.name.slice(0, 32);
        if (JSON.stringify(clean).length > 2000) break;
        Object.assign(client.presence, clean);
        broadcast(zineId, { t: 'presence', id: client.id, p: clean }, client);
        break;
      }
      case 'plugin':
        if (typeof msg.plugin === 'string') plugins.hookMessage(zineId, msg.plugin, msg.data, { id: client.id, ...client.presence });
        break;
    }
  });

  ws.on('close', () => {
    room.delete(client);
    if (room.size === 0) rooms.delete(zineId);
    broadcast(zineId, { t: 'leave', id: client.id });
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

const shutdown = () => {
  const done = () => {
    store.flush();
    process.exit(0);
  };
  if (!sim) return done();
  // let the bots clean up first (they need the server for that), but don't wait forever
  sim.proc.once('exit', () => setTimeout(done, 300));
  stopSim();
  setTimeout(done, 4000).unref();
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
