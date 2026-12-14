// Magazine mode: every page of the zine as a picture, for the 3D magazine in the editor (public/mag.js).
// Headless Chromium opens /render.html (the print renderer, so the magazine looks exactly like the print)
// and takes one screenshot per page, over the DevTools protocol. The pictures are cached per version of the
// zine's content: everyone looking at the same zine shares one render, and nothing is rendered twice.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { contributors } from '../public/core.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SCALE = 3; // device pixels per CSS pixel: an A7 page (74 mm ≈ 280 px) becomes ~840 × 1190

export class MagRenderer {
  constructor({ dataDir, port, chrome, salt = '' }) {
    this.dir = path.join(dataDir, 'mag');
    fs.mkdirSync(this.dir, { recursive: true });
    this.port = port;
    this.chrome = chrome;
    this.salt = salt; // the build: new code, new pictures
    this.jobs = new Map(); // missing-pages key -> promise
    this.progress = new Map(); // zine id -> { done, total } while its pages render (for the loading percentage)
    this.queue = Promise.resolve(); // one Chromium at a time
  }

  /** Each page's fingerprint: its content, where it sits (the page number), and for the back of the cover the
   *  names listed on it. Only pages whose fingerprint changed get rendered again. */
  keys(zine) {
    const names = contributors(zine);
    return zine.pages.map((page, i) => crypto.createHash('sha1')
      .update(JSON.stringify({ s: this.salt, f: zine.format, page, i, n: zine.pages.length, names: i === 1 ? names : null }))
      .digest('hex').slice(0, 16));
  }

  /** { pages: [url per page], w, h }: what's cached, plus a render of whatever changed. */
  async get(zine) {
    if (!this.chrome) throw new Error('Chromium not found — set CHROME_PATH');
    const out = path.join(this.dir, zine.id);
    fs.mkdirSync(out, { recursive: true });
    const keys = this.keys(zine);
    const file = (k) => path.join(out, `${k}.jpg`);
    const missing = zine.pages.filter((_, i) => !fs.existsSync(file(keys[i])));
    if (missing.length) {
      const job = missing.map((p) => keys[zine.pages.indexOf(p)]).join(',');
      if (!this.jobs.has(job)) {
        const prog = { done: 0, total: missing.length + 3 }; // three steps to get going (Chromium up, connected, pages laid out), then one per page
        this.progress.set(zine.id, prog);
        const run = (this.queue = this.queue.catch(() => {}).then(() => this.render(zine, missing, (p) => file(keys[zine.pages.indexOf(p)]), () => prog.done++)));
        this.jobs.set(job, run);
        run.finally(() => { this.jobs.delete(job); if (this.progress.get(zine.id) === prog) this.progress.delete(zine.id); }).catch(() => {});
      }
      await this.jobs.get(job);
      this.prune(out, new Set(keys));
    }
    const fmt = { A6: [105, 148], A7: [74, 105] }[zine.format || 'A7'] || [74, 105];
    return { pages: keys.map((k) => `/api/mag/files/${zine.id}/${k}.jpg`), w: fmt[0], h: fmt[1] };
  }

  /** Drop pictures no page uses any more (a few minutes old, so a client loading the previous set still gets them). */
  prune(out, keep) {
    const old = Date.now() - 5 * 60 * 1000;
    for (const f of fs.readdirSync(out)) {
      const k = f.replace(/\.jpg$/, '');
      if (keep.has(k)) continue;
      try { if (fs.statSync(path.join(out, f)).mtimeMs < old) fs.rmSync(path.join(out, f)); } catch {}
    }
  }

  async render(zine, pages, fileFor, onPage = () => {}) {
    const started = Date.now();
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'refactor-mag-'));
    const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
      `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--window-size=1400,1000', 'about:blank'];
    if (process.getuid?.() === 0) args.unshift('--no-sandbox');
    const proc = spawn(this.chrome, args, { stdio: 'ignore' });
    let ws;
    try {
      // Chromium writes its DevTools port into the profile once it listens
      let port;
      for (let i = 0; i < 150 && !port; i++) {
        await sleep(100);
        try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {}
      }
      if (!port) throw new Error('Chromium did not start');
      onPage(); // step: Chromium is up
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      const page = targets.find((t) => t.type === 'page');
      ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 });
      await new Promise((ok, fail) => { ws.once('open', ok); ws.once('error', fail); });
      let n = 0;
      const waiting = new Map();
      ws.on('message', (m) => {
        const d = JSON.parse(m);
        const w = waiting.get(d.id);
        if (!w) return;
        waiting.delete(d.id);
        d.error ? w.fail(new Error(d.error.message)) : w.ok(d.result);
      });
      const send = (method, params = {}) => new Promise((ok, fail) => {
        const id = ++n;
        waiting.set(id, { ok, fail });
        ws.send(JSON.stringify({ id, method, params }));
      });
      const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;

      await send('Page.enable');
      onPage(); // step: connected
      await send('Page.navigate', { url: `http://127.0.0.1:${this.port}/render.html?zine=${encodeURIComponent(zine.id)}&pages=${pages.map((p) => p.id).join(',')}&mag=1` });
      for (let i = 0; i < 300; i++) {
        if (await ev(`document.documentElement.dataset.ready === '1'`).catch(() => false)) break;
        await sleep(100);
      }
      await sleep(150); // a frame for the last pictures to paint
      onPage(); // step: the pages are laid out
      const rects = await ev(`JSON.stringify([...document.querySelectorAll('.page')].map((p) => { const r = p.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; }))`).then(JSON.parse);
      if (rects.length !== pages.length) throw new Error(`rendered ${rects.length} of ${pages.length} pages`);
      for (let i = 0; i < rects.length; i++) {
        const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88, captureBeyondViewport: true, clip: { ...rects[i], scale: SCALE } });
        fs.writeFileSync(fileFor(pages[i]), Buffer.from(shot.data, 'base64'));
        onPage();
      }
      console.log(`[mag] rendered ${pages.length} page(s) of ${zine.id} in ${Date.now() - started} ms`);
    } finally {
      ws?.close();
      proc.kill('SIGKILL');
      setTimeout(() => fs.rmSync(profile, { recursive: true, force: true }), 500);
    }
  }

}
