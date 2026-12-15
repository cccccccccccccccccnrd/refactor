// Cursor themes from the rw-designer.com cursor library, live: browse and search the library, and turn
// any set into a theme the browser can use. The server downloads a set's .cur/.ani files once, converts
// the cursors we need to PNG (with their hotspots) and keeps them in DATA_DIR/cursors/<slug>/ with a
// manifest.json, so every client gets them from the print box, not from the internet.
//
// Every set keeps its author and license (shown in the panel); the library's sets are mostly CC BY or
// CC BY-NC, fine for a non-commercial zine at a congress.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SITE = 'https://www.rw-designer.com';
const UA = 'Mozilla/5.0 (refactor zine editor; cursor themes)';
const SLUG = /^[a-z0-9][a-z0-9_-]{0,80}$/i;

// the library's role classes (class="itemteaser cur…") → our CSS cursor names
const ROLES = {
  curarrow: 'default',
  curlink: 'pointer',
  curtext: 'text',
  curmove: 'move',
  curhorz: 'ew-resize',
  curvert: 'ns-resize',
  curnwse: 'nwse-resize',
  curnesw: 'nesw-resize',
  curunav: 'not-allowed',
  curprec: 'crosshair',
  curbusy: 'wait',
  curwork: 'progress',
  curhelp: 'help',
};

// ---------------------------------------------------------------------------
// .cur / .ani → PNG

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const chunk = (t, d) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** A .cur (or .ico) file → { png, w, h, x, y }: the image closest to 32 px. */
export function curToPng(buf) {
  const type = buf.readUInt16LE(2), count = buf.readUInt16LE(4);
  if ((type !== 1 && type !== 2) || !count || count > 64) throw new Error('not a cursor');
  const entries = [];
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 16;
    entries.push({ w: buf[o] || 256, h: buf[o + 1] || 256, x: type === 2 ? buf.readUInt16LE(o + 4) : 0, y: type === 2 ? buf.readUInt16LE(o + 6) : 0, size: buf.readUInt32LE(o + 8), off: buf.readUInt32LE(o + 12) });
  }
  entries.sort((a, b) => Math.abs(a.w - 32) - Math.abs(b.w - 32) || b.w - a.w);
  const e = entries[0];
  const img = buf.subarray(e.off, e.off + e.size);
  if (img.readUInt32BE(0) === 0x89504e47) return { png: Buffer.from(img), w: img.readUInt32BE(16), h: img.readUInt32BE(20), x: e.x, y: e.y };
  // BMP: BITMAPINFOHEADER, then palette, colour bits (bottom-up), then the 1-bit AND mask
  const hs = img.readUInt32LE(0), bw = img.readInt32LE(4), bpp = img.readUInt16LE(14);
  const w = bw, h = Math.abs(img.readInt32LE(8)) / 2;
  const ncol = img.readUInt32LE(32) || (bpp <= 8 ? 1 << bpp : 0);
  const pal = hs;
  let p = hs + ncol * 4;
  const stride = Math.ceil((w * bpp) / 32) * 4;
  const xor = p; p += stride * h;
  const mstride = Math.ceil(w / 32) * 4;
  const and = p;
  const hasMask = and + mstride * h <= img.length;
  const rgba = Buffer.alloc(w * h * 4);
  let anyAlpha = false;
  if (bpp === 32) for (let i = 0; i < w * h && !anyAlpha; i++) if (img[xor + (Math.floor(i / w)) * stride + (i % w) * 4 + 3]) anyAlpha = true;
  for (let y = 0; y < h; y++) {
    const row = xor + (h - 1 - y) * stride, mrow = and + (h - 1 - y) * mstride;
    for (let x = 0; x < w; x++) {
      let r, g, b, a = 255;
      if (bpp === 32) { b = img[row + x * 4]; g = img[row + x * 4 + 1]; r = img[row + x * 4 + 2]; a = anyAlpha ? img[row + x * 4 + 3] : 255; }
      else if (bpp === 24) { b = img[row + x * 3]; g = img[row + x * 3 + 1]; r = img[row + x * 3 + 2]; }
      else {
        const bit = x * bpp, idx = (img[row + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        b = img[pal + idx * 4]; g = img[pal + idx * 4 + 1]; r = img[pal + idx * 4 + 2];
      }
      const masked = hasMask && (img[mrow + (x >> 3)] >> (7 - (x & 7))) & 1;
      if (masked && !(bpp === 32 && anyAlpha)) {
        // transparent, unless it's an "inverted screen" pixel: draw those black so they still show
        a = r || g || b ? 255 : 0;
        if (a) r = g = b = 0;
      }
      const o = (y * w + x) * 4;
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = a;
    }
  }
  return { png: png(w, h, rgba), w, h, x: e.x, y: e.y };
}

/** An animated .ani → its first frame, as from curToPng. */
export function aniToPng(buf) {
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'ACON') throw new Error('not an animated cursor');
  const find = (start, end) => {
    for (let o = start; o + 8 <= end;) {
      const id = buf.toString('latin1', o, o + 4), size = buf.readUInt32LE(o + 4);
      if (id === 'icon') return buf.subarray(o + 8, o + 8 + size);
      if (id === 'LIST') {
        const hit = find(o + 12, Math.min(end, o + 8 + size));
        if (hit) return hit;
      }
      o += 8 + size + (size & 1);
    }
    return null;
  };
  const icon = find(12, buf.length);
  if (!icon) throw new Error('no frames');
  return curToPng(icon);
}

// ---------------------------------------------------------------------------
// fetching from the library

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&apos;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).trim();

async function get(url, as = 'text') {
  const res = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return as === 'text' ? res.text() : Buffer.from(await res.arrayBuffer());
}

function parseTeasers(html) {
  const items = [];
  const re = /<div class="itemteaser">(?:<span[^>]*><\/span>)*<a class="item" href="\/cursor-set\/([^"]+)"><img src="[^"]*"[^>]*><span class="setname">([^<]*)<\/span><\/a><div>(?:<span class="author">by <a[^>]*>([^<]*)<\/a><\/span>)?(?:<span class="downloads"[^>]*>([^<]*)<\/span>)?/g;
  for (let m; (m = re.exec(html));) {
    if (!SLUG.test(m[1])) continue;
    items.push({ slug: m[1], name: decode(m[2]).replace(/\s+Cursors$/i, ''), author: m[3] ? decode(m[3]) : '', downloads: m[4] ? decode(m[4]) : '' });
  }
  return items;
}

export class CursorThemes {
  constructor(dataDir) {
    this.dir = path.join(dataDir, 'cursors');
    fs.mkdirSync(path.join(this.dir, '_teasers'), { recursive: true });
    this.pages = new Map(); // listing cache: key -> { at, data }
    this.installing = new Map(); // slug -> promise
    this.last = 0; // newest page offset in the library (set-N)
  }

  async cached(key, fn, ttl = 10 * 60_000) {
    const hit = this.pages.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.data;
    const data = await fn();
    this.pages.set(key, { at: Date.now(), data });
    return data;
  }

  /** One page of the library, newest first (40 sets a page), or search results. */
  async library({ page = 0, search = '' } = {}) {
    page = Math.max(0, Math.floor(page) || 0);
    search = String(search).trim().slice(0, 60);
    if (search) {
      return this.cached(`s:${search}`, async () => {
        const html = await get(`${SITE}/cursor-library?search=${encodeURIComponent(search)}`);
        return { items: parseTeasers(html), page: 0, pages: 1, search };
      });
    }
    return this.cached(`p:${page}`, async () => {
      if (!this.last) {
        const first = await get(`${SITE}/cursor-library/set-0`);
        const m = /class="itemlast"><a href="\/cursor-library\/set-(\d+)"/.exec(first);
        this.last = m ? Number(m[1]) : 0;
      }
      const offset = Math.max(0, this.last - page * 40);
      const html = await get(`${SITE}/cursor-library/set-${offset}`);
      return { items: parseTeasers(html).reverse(), page, pages: Math.floor(this.last / 40) + 1 };
    });
  }

  /** The set's teaser picture, kept on disk. */
  async teaser(slug) {
    if (!SLUG.test(slug)) throw new Error('bad set name');
    const file = path.join(this.dir, '_teasers', `${slug}.png`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, await get(`${SITE}/cursor-teaser/${slug}.png`, 'buffer'));
    return file;
  }

  manifestFile(slug) { return path.join(this.dir, slug, 'manifest.json'); }

  /** A set as a theme: downloaded and converted the first time, from disk after that. */
  async theme(slug) {
    if (!SLUG.test(slug)) throw new Error('bad set name');
    const file = this.manifestFile(slug);
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!this.installing.has(slug)) {
      this.installing.set(slug, this.install(slug).finally(() => this.installing.delete(slug)));
    }
    return this.installing.get(slug);
  }

  async install(slug) {
    const html = await get(`${SITE}/cursor-set/${slug}`);
    const title = decode((/<h1>(?:<span>.*?<\/span>)?([^<]*)<\/h1>/.exec(html) || [])[1] || slug).replace(/\s+Cursors$/i, '');
    const license = decode((/under the <strong>([^<]*)<\/strong>/.exec(html) || [])[1] || 'see the set page');
    const author = decode((/rel="author"[^>]*>(?:<img[^>]*>)?<span>([^<]*)<\/span>/.exec(html) || [])[1] || '');
    const members = [];
    const re = /class="itemteaser (cur[a-z]+)"><a class="download" href="(\/cursor-download\/(\d+)\/[^"]+)"/g;
    for (let m; (m = re.exec(html));) members.push({ role: ROLES[m[1]], href: m[2] });
    if (!members.length) throw new Error('no cursors found in that set');
    const dir = path.join(this.dir, slug);
    fs.mkdirSync(dir, { recursive: true });
    const roles = {};
    for (const { role, href } of members) {
      if (!role || roles[role]) continue; // first cursor of each role
      try {
        const buf = await get(SITE + href, 'buffer');
        const c = /\.ani$/i.test(href) ? aniToPng(buf) : curToPng(buf);
        if (c.w > 128 || c.h > 128) continue; // browsers ignore bigger cursors
        fs.writeFileSync(path.join(dir, `${role}.png`), c.png);
        roles[role] = { url: `/cursor-themes/${slug}/${role}.png`, w: c.w, h: c.h, x: Math.min(c.x, c.w - 1), y: Math.min(c.y, c.h - 1) };
      } catch (e) {
        console.warn(`[cursors] ${slug} ${href}: ${e.message}`);
      }
    }
    if (!roles.default) {
      // no plain arrow in the set: use the first cursor we could convert as the arrow
      const first = Object.values(roles)[0];
      if (!first) throw new Error('none of the cursors in that set could be read');
      roles.default = first;
    }
    const manifest = { slug, title, author, license, url: `${SITE}/cursor-set/${slug}`, roles, installed: Date.now() };
    fs.writeFileSync(this.manifestFile(slug), JSON.stringify(manifest, null, 1));
    console.log(`[cursors] installed ${slug}: ${Object.keys(roles).join(', ')}`);
    return manifest;
  }

  /** Themes already on this box. */
  installed() {
    return fs.readdirSync(this.dir).filter((d) => SLUG.test(d) && fs.existsSync(this.manifestFile(d))).map((d) => JSON.parse(fs.readFileSync(this.manifestFile(d), 'utf8')));
  }
}

export default function (api) {
  const cursors = new CursorThemes(api.dataDir);
  const { send, serveFile } = api;
  api.presenceField('cur', (slug) => typeof slug === 'string' && SLUG.test(slug) ? slug : null);

  // Keep the URLs in installed manifests and the standalone simulator working.
  api.route('GET', /^\/api\/cursors\/library$/, async (req, res, url) => {
    try {
      return send(res, 200, await cursors.library({ page: Number(url.searchParams.get('page')) || 0, search: url.searchParams.get('search') || '' }));
    } catch (e) {
      return send(res, 502, { error: 'cursor library not reachable: ' + e.message });
    }
  });
  api.route('GET', /^\/api\/cursors\/installed$/, (req, res) => send(res, 200, cursors.installed()));
  api.route('GET', /^\/api\/cursors\/teaser\/[\w-]+\.png$/, async (req, res, url) => {
    try {
      const file = await cursors.teaser(path.basename(url.pathname, '.png'));
      return serveFile(res, cursors.dir, path.relative(cursors.dir, file), { cache: true });
    } catch (e) {
      return send(res, 404, { error: e.message });
    }
  });
  api.route('GET', /^\/api\/cursors\/set\/[\w-]+$/, async (req, res, url) => {
    try {
      return send(res, 200, await cursors.theme(path.basename(url.pathname)));
    } catch (e) {
      return send(res, 502, { error: e.message });
    }
  });
  api.route('GET', /^\/cursor-themes\/[\w-]+\/[\w.-]+$/, (req, res, url) =>
    serveFile(res, cursors.dir, url.pathname.slice('/cursor-themes/'.length), { cache: true }));
}
