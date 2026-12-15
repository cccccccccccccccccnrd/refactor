// Printing: headless Chromium renders /render.html to a PDF (same renderer as the editor,
// so what you see is what gets printed), then the PDF is handed to CUPS `lp`.
//
// Environment:
//   CHROME_PATH   path to chromium/chrome (auto-detected otherwise)
//   PRINTER       CUPS printer name (lp -d). Setting it enables real printing.
//   PRINT=1       enable printing to the default CUPS printer without naming one
//   LP_OPTIONS    extra lp args, default "-o media=A6"

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';

const CANDIDATES = [
  'chromium',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const c of CANDIDATES) {
    if (c.startsWith('/')) {
      if (fs.existsSync(c)) return c;
      continue;
    }
    try {
      return execFileSync('which', [c], { encoding: 'utf8' }).trim();
    } catch {}
  }
  return null;
}

function run(cmd, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      code === 0 ? resolve(out) : reject(new Error(`${path.basename(cmd)} exited ${code}: ${out.slice(-500)}`));
    });
  });
}

export class Printer {
  constructor({ dataDir, port, plugins }) {
    this.outDir = path.join(dataDir, 'prints');
    fs.mkdirSync(this.outDir, { recursive: true });
    this.port = port;
    this.plugins = plugins;
    this.chrome = findChrome();
    this.enabled = !!(process.env.PRINTER || process.env.PRINT === '1');
    // booklet: A4 double-sided, four zines per print (see public/booklet-info.js); a6: one page per sheet
    this.layout = process.env.PRINT_LAYOUT === 'a6' ? 'a6' : 'booklet';
    this.queue = Promise.resolve();
    this.pending = 0;
    console.log(`[print] chrome: ${this.chrome || 'NOT FOUND (set CHROME_PATH)'}`);
    console.log(`[print] layout: ${this.layout === 'booklet' ? 'A4 booklet, double-sided, four zines per print' : 'one page per sheet'}`);
    console.log(`[print] printer: ${this.enabled ? process.env.PRINTER || '(CUPS default)' : 'disabled, PDFs only (set PRINTER=name)'}`);
  }

  status() {
    return { chrome: !!this.chrome, printing: this.enabled, layout: this.layout, printer: process.env.PRINTER || null, pending: this.pending };
  }

  async renderPdf(zineId, pageIds, file, extra = {}) {
    if (!this.chrome) throw new Error('Chromium not found — set CHROME_PATH');
    const q = new URLSearchParams({ zine: zineId });
    if (pageIds?.length) q.set('pages', pageIds.join(','));
    if (this.layout === 'booklet') q.set('layout', 'booklet');
    for (const [k, v] of Object.entries(extra)) if (v != null) q.set(k, String(v));
    const url = `http://127.0.0.1:${this.port}/render.html?${q}`;
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'refactor-chrome-'));
    const args = [
      '--headless',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      `--user-data-dir=${profile}`,
      '--no-pdf-header-footer',
      '--run-all-compositor-stages-before-draw',
      '--virtual-time-budget=8000',
      `--print-to-pdf=${file}`,
      url,
    ];
    if (process.getuid?.() === 0) args.unshift('--no-sandbox');
    try {
      await run(this.chrome, args, 90000);
    } finally {
      fs.rmSync(profile, { recursive: true, force: true });
    }
    if (!fs.existsSync(file)) throw new Error('PDF was not created');
    return file;
  }

  /** The print file as it would go to the printer, without printing it (the panel's File button). Cached per
   *  version of the zine, so opening it again costs nothing; rendered in the same queue as the prints. */
  preview(zine) {
    const key = crypto.createHash('sha1').update(JSON.stringify(zine)).digest('hex').slice(0, 16);
    const dir = path.join(this.outDir, 'preview');
    const file = path.join(dir, `${zine.id}-${key}.pdf`);
    if (fs.existsSync(file)) return Promise.resolve(file);
    this.previews ||= new Map();
    if (this.previews.has(file)) return this.previews.get(file); // someone else asked for the same one
    const p = this.queue.then(async () => {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp.pdf`;
      await this.renderPdf(zine.id, null, tmp);
      fs.renameSync(tmp, file);
      // only the latest file per zine is kept
      for (const f of fs.readdirSync(dir)) if (f.startsWith(`${zine.id}-`) && path.join(dir, f) !== file) fs.rmSync(path.join(dir, f), { force: true });
      return file;
    }).finally(() => this.previews.delete(file));
    this.previews.set(file, p);
    this.queue = p.catch(() => {});
    return p;
  }

  /** Render (and maybe print) a zine. Jobs run one at a time — the Pi will thank you. */
  submit({ zineId, pages = null, copies = 1, print = true, by = 'someone', no = null, at = null }) {
    this.pending++;
    const job = {
      zineId,
      pages,
      copies: Math.max(1, Math.min(20, copies | 0)),
      print: print && this.enabled,
      by,
      no,
      at,
      printer: process.env.PRINTER || null,
      lpArgs: (process.env.LP_OPTIONS ?? (this.layout === 'booklet' ? '-o media=A4 -o sides=two-sided-long-edge -o print-scaling=none' : '-o media=A7')).split(/\s+/).filter(Boolean),
      pdf: path.join(this.outDir, `${zineId}-${new Date().toISOString().replace(/[:.]/g, '-')}.pdf`),
    };
    const p = this.queue.then(async () => {
      try {
        await this.plugins.hook('beforePrint', job);
        await this.renderPdf(job.zineId, job.pages, job.pdf, { no: job.no, t: job.at });
        await this.plugins.hook('afterPdf', job);
        if (job.print) {
          const args = [...(job.printer ? ['-d', job.printer] : []), '-n', String(job.copies), '-t', `refactor by ${job.by}`.slice(0, 60), ...job.lpArgs, job.pdf];
          job.lpOutput = (await run('lp', args)).trim();
          console.log(`[print] ${job.lpOutput}`);
        }
        return job;
      } finally {
        this.pending--;
      }
    });
    this.queue = p.catch(() => {});
    return p;
  }
}
