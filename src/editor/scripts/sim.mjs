#!/usr/bin/env node
// refactor simulation mode: bots that join the zine like people do, so the multiplayer UI (cursors,
// selections, editing locks, people chips, the online count, spreads appearing and moving) can be
// tried out without a room full of humans.
//
//   npm run sim                                3 bots on http://localhost:8040
//   npm run sim -- --bots 5 --minutes 10       5 bots, gone after 10 minutes
//   npm run sim -- --url http://lilnet:8040    on another host (add --key if it has one)
//   npm run sim -- --speed 2                   everything twice as fast
//   npm run sim -- --steady                    nobody comes or goes (default: bots now and then
//                                              leave and others arrive)
//   npm run sim -- --verbose                   print what every bot does
//   npm run sim -- --clean                     only remove leftovers of earlier runs
//
// Every bot has a personality (writer, designer, editor, lurker) that decides what it likes to do:
// write and retype text with typos, place shapes and dithered pictures, restyle, duplicate, layer,
// drag things across the fold, add spreads and fill them, move its spreads around, follow people.
//
// Bots look at, point at, select and follow anything and anyone, but they only change or delete
// what bots made (elements marked by: "bot …", pages with ids starting "bot-"), and they remove
// their own things when they leave. A bot page is only removed while it holds nothing but bot
// elements, so a page a human has worked on stays.

import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { applyOp, PAGE } from '../public/core.js';

const require = createRequire(import.meta.url);
const WebSocket = require('ws');

// ---------------------------------------------------------------------------
// options

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true;
};
const BASE = String(opt('url', process.env.SIM_URL || `http://localhost:${process.env.PORT || 8040}`)).replace(/\/$/, '');
const KEY = opt('key', process.env.REFACTOR_KEY || process.env.ZINE_KEY || '');
const BOTS = Math.max(1, Math.min(16, Number(opt('bots', 3)) || 3));
const MINUTES = Number(opt('minutes', 0)) || 0;
const SPEED = Math.max(0.25, Math.min(8, Number(opt('speed', 1)) || 1));
const STEADY = opt('steady', false) === true;
const VERBOSE = opt('verbose', false) === true;
const CLEAN_ONLY = opt('clean', false) === true;

const BOT_PREFIX = 'bot '; // older runs named bots "bot …"; kept to clean up after them
const BOT_EL = 'bot-'; // ids of what bots make start with this, so they can clean up without touching anyone else's
const PAGE_PREFIX = 'bot-';
const MAX_OWN = 10; // elements a bot keeps at most (an article spread alone is up to 6)
const MAX_SPREADS = 2; // spreads a bot keeps at most
const MAX_PAGES = 40; // bots stop adding spreads beyond this

// one bot per name, never a name with a number added: at most this many bots run at once
const NAMES = ['lilnet', 'twin', 'snuk', 'maci', 'guapi', 'emoxy', 'anti', 'gumo', 'e2', 'swamp', 'arr'];
// lorem ipsum for paragraphs and articles
const LOREM = ('lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua '
  + 'ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat duis aute irure dolor in '
  + 'reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt in '
  + 'culpa qui officia deserunt mollit anim id est laborum').split(' ');
const TITLES = ['lorem ipsum', 'dolor sit amet', 'consectetur', 'magna aliqua', 'ex ea commodo', 'velit esse', 'nulla pariatur', 'in culpa'];
const BODY_PT = [5, 5.5, 6, 6.5]; // small print, like a book: never over 6.5 pt
const WORDS = ['refactor', 'zine', '40c3', 'hello', 'cut', 'paste', 'fold', 'print', 'noise', 'signal', 'glitch', 'loop', 'patch', 'merge',
  'ship it', 'xerox', 'staple', 'hack', 'the planet', 'free', 'software', 'tube', 'chaos', 'tent', 'mate', 'blinken', 'lights', 'pixel', 'riso'];
const HEADLINES = ['REFACTOR', 'NOISE', 'CUT & PASTE', '40C3', 'FREE THE BITS', 'HACK THE PRINT', 'ZINE OR DIE', 'XEROX ME', 'NO SIGNAL', 'LOOP'];
const SHAPES = ['rect', 'ellipse', 'burst', 'line'];
// the printer prints black only: black, and white (paper)
const BW = ['#000000', '#ffffff'];
const FILLS = [...BW, '#000000'];
const DITHERS = ['floyd', 'atkinson', 'bayer', 'halftone', 'threshold', 'off'];
const FONTS = ['Comic Code'];

// what each kind of bot likes to do (relative weights)
const PERSONALITIES = {
  writer: { wander: 2, look: 2, follow: 1, addText: 5, retype: 4, drag: 2, restyle: 2, duplicate: 1, layer: 1, cross: 1, addShape: 1, addImage: 0.5, remove: 1.5, addSpread: 2.5, moveSpread: 0.3, removeSpread: 0.3, idle: 1 },
  designer: { wander: 2, look: 2, follow: 1, addText: 1.5, retype: 1, drag: 4, restyle: 4, duplicate: 2, layer: 2, cross: 1.5, addShape: 4, addImage: 3, remove: 1.5, addSpread: 0.6, moveSpread: 0.3, removeSpread: 0.3, idle: 1 },
  editor: { wander: 2, look: 3, follow: 1.5, addText: 1.5, retype: 1, drag: 2, restyle: 1.5, duplicate: 1, layer: 1, cross: 1, addShape: 1, addImage: 1, remove: 1, addSpread: 3, moveSpread: 2, removeSpread: 1.2, idle: 1 },
  lurker: { wander: 4, look: 4, follow: 4, addText: 0.5, retype: 0.3, drag: 0.5, restyle: 0.5, duplicate: 0, layer: 0, cross: 0, addShape: 0.5, addImage: 0, remove: 0.5, addSpread: 0, moveSpread: 0, removeSpread: 0, idle: 3 },
};
const KINDS = Object.keys(PERSONALITIES);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms / SPEED));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const chance = (p) => Math.random() < p;
const uid = () => Math.random().toString(36).slice(2, 10);
const r1 = (v) => Math.round(v * 2) / 2;
const isBotEl = (el) => el.id.startsWith(BOT_EL) || (typeof el.by === 'string' && el.by.startsWith(BOT_PREFIX));
const isBotName = (n) => NAMES.includes(String(n || '').replace(/\d+$/, '')) || String(n || '').startsWith(BOT_PREFIX);

const cap = (w) => w[0].toUpperCase() + w.slice(1);
const sentence = () => {
  const words = Array.from({ length: 6 + Math.floor(rand(0, 11)) }, () => pick(LOREM));
  if (words.length > 8 && chance(0.4)) words[Math.floor(words.length / 2)] += ',';
  return `${cap(words.join(' '))}${pick(['.', '.', '.', '.', '?'])}`;
};
// lorem ipsum of about `chars` characters, in whole sentences, sometimes split into paragraphs
function lorem(chars) {
  let s = sentence();
  for (;;) {
    const next = sentence();
    if (s.length + next.length + 1 > chars) break;
    s += (chance(0.18) ? '\n\n' : ' ') + next;
  }
  return s;
}
// roughly how many characters fit a text box (Comic Code is monospaced: 0.6 em wide, leading 1.2)
const capacity = (w, h, pt) => Math.floor(w / (pt * 0.3528 * 0.6)) * Math.floor(h / (pt * 0.3528 * 1.2)) * 0.6; // 0.6: room for word wrap and paragraph breaks
const isBotPage = (p) => p.id.startsWith(PAGE_PREFIX);
const withKey = (u) => (KEY ? `${u}${u.includes('?') ? '&' : '?'}key=${encodeURIComponent(KEY)}` : u);

async function zineId() {
  const res = await fetch(withKey(`${BASE}/api/zines`));
  if (!res.ok) throw new Error(`${BASE}/api/zines → ${res.status}`);
  const list = await res.json();
  const z = list.find((z) => !z.archived) || list[0];
  if (!z) throw new Error('no zine on the server');
  return z.id;
}

// ---------------------------------------------------------------------------
// pictures for the image bots: small generated PNGs (gradients and blobs) as data URLs

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function picture(w = 120, h = 90) {
  const blobs = Array.from({ length: 2 + Math.floor(rand(0, 3)) }, () => ({ x: rand(0, w), y: rand(0, h), r: rand(12, 40), v: rand(-120, 120) }));
  const angle = rand(0, Math.PI), ca = Math.cos(angle), sa = Math.sin(angle);
  const tint = [1, 1, 1]; // black and white, like the print
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      let v = 128 + 120 * (((x - w / 2) * ca + (y - h / 2) * sa) / (w / 2));
      for (const b of blobs) {
        const d = Math.hypot(x - b.x, y - b.y);
        if (d < b.r) v += b.v * (1 - d / b.r);
      }
      v = Math.max(0, Math.min(255, v));
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = v * tint[0]; raw[o + 1] = v * tint[1]; raw[o + 2] = v * tint[2];
    }
  }
  const chunk = (t, d) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
  return { src: `data:image/png;base64,${png.toString('base64')}`, iw: w, ih: h };
}

// ---------------------------------------------------------------------------
// one bot

class Bot {
  constructor(name, zid) {
    this.name = name;
    this.kind = pick(KINDS);
    this.zid = zid;
    this.zine = null;
    this.peers = new Map(); // id -> presence, for following people
    this.mine = new Set(); // element ids this bot made
    this.spreads = []; // [pageIdA, pageIdB] pairs this bot added
    this.cursor = null; // {x, y, page}
    this.pres = { page: null, sel: null, editing: null };
    this.alive = true;
    this.leaving = false;
  }

  log(...a) { if (VERBOSE) console.log(`[${this.name}·${this.kind}]`, ...a); }

  connect() {
    const ws = new WebSocket(withKey(`${BASE.replace(/^http/, 'ws')}/ws?zine=${this.zid}`));
    this.ws = ws;
    return new Promise((resolve, reject) => {
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw);
        if (msg.t === 'hello') {
          this.zine = msg.zine;
          this.me = msg.id;
          for (const p of msg.peers) this.peers.set(p.id, p);
          resolve();
        } else if (msg.t === 'nack') this.zine = msg.zine;
        else if (msg.t === 'op' && this.zine) {
          try { applyOp(this.zine, msg.op); } catch { /* out of step: the next nack resyncs */ }
        } else if (msg.t === 'presence') this.peers.set(msg.id, { ...this.peers.get(msg.id), ...msg.p });
        else if (msg.t === 'leave') this.peers.delete(msg.id);
      });
      ws.on('close', () => (this.alive = false));
    });
  }

  send(msg) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); }
  op(op) {
    if (this.leaving && op.t !== 'el.remove' && op.t !== 'page.remove') return; // nothing new once on its way out
    this.send({ t: 'op', op });
  }
  presence() { this.send({ t: 'presence', p: { name: this.name, color: '#888888', ...this.pres, cursor: this.away ? null : this.cursor, cur: this.cur || null } }); }

  // --- what the bot sees
  pages() { return this.zine.pages; }
  page(id) { return this.zine.pages.find((p) => p.id === id); }
  index(id) { return this.zine.pages.findIndex((p) => p.id === id); }
  find(id) {
    for (const p of this.zine.pages) {
      const el = p.elements.find((e) => e.id === id);
      if (el) return { page: p, el };
    }
    return null;
  }
  own(type) { return [...this.mine].map((id) => this.find(id)).filter((f) => f && (!type || f.el.type === type)); }
  lockedByOther(id) { for (const p of this.peers.values()) if (p.editing === id) return true; return false; }
  partner(pageId) { const i = this.index(pageId); return i < 0 ? null : this.pages()[i % 2 ? i - 1 : i + 1] || null; }
  topZ(page) { return Math.max(0, ...page.elements.map((e) => e.z || 0)) + 1; }
  // my spreads that are still where spreads belong (two of mine next to each other at an even index)
  ownSpreads() {
    return this.spreads.filter(([a, b]) => {
      const i = this.index(a);
      return i > 0 && i % 2 === 0 && this.pages()[i + 1]?.id === b;
    });
  }

  // --- moving the cursor: an eased, slightly wobbly glide at ~30 presence updates a second
  async glide(page, x, y, ms = rand(400, 1100)) {
    const from = this.cursor && this.cursor.page === page ? this.cursor : { x: x + rand(-30, 30), y: y + rand(-30, 30) };
    const steps = Math.max(4, Math.round(ms / 33));
    for (let i = 1; i <= steps && this.alive; i++) {
      const t = i / steps, e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const wob = Math.sin(t * Math.PI) * 3;
      this.cursor = { x: r1(from.x + (x - from.x) * e + wob), y: r1(from.y + (y - from.y) * e - wob), page };
      this.presence();
      await sleep(33);
    }
  }
  goTo(page) {
    if (this.pres.page !== page) {
      this.pres = { ...this.pres, page, sel: null };
      this.presence();
    }
  }
  select(id) { this.pres = { ...this.pres, sel: id }; this.presence(); }
  async approach(page, el) {
    this.goTo(page.id);
    await this.glide(page.id, el.x + el.w / 2, el.y + el.h / 2);
    this.select(el.id);
  }
  placeOn(page, w, h) {
    // somewhere inside the margins
    return { x: r1(rand(6, Math.max(6, PAGE.w - w - 6))), y: r1(rand(6, Math.max(6, PAGE.h - h - 6))) };
  }
  // pages a bot likes to work on: its own spreads first, then anywhere
  // pages holding an article (anyone's) are left as they are
  // and the cover (pages 1 and 2) is locked for anyone alone: bots leave it be
  free(page) { return !!page && this.index(page.id) >= 2 && !page.elements.some((e) => e.props?.article); }
  workPage() {
    const own = this.ownSpreads().flat().map((id) => this.page(id)).filter((p) => this.free(p));
    if (own.length && chance(0.6)) return pick(own);
    const free = this.pages().filter((p) => this.free(p));
    const rest = free.length ? free : this.pages().slice(2);
    return rest.length ? pick(rest) : null;
  }
  // keep: part of an article spread, left alone afterwards (not dragged, restyled or rewritten; it goes with its spread)
  addEl(page, el, { keep = false } = {}) {
    const full = { id: BOT_EL + uid(), rot: 0, z: this.topZ(page), by: this.name, ...el };
    if (keep) full.props = { ...full.props, article: true };
    this.op({ t: 'el.add', page: page.id, el: full });
    if (!keep) this.mine.add(full.id);
    return full;
  }

  // ---------------------------------------------------------------------------
  // things to do

  async wander() {
    const p = this.pres.page ? this.page(this.pres.page) : null;
    // never the cover (pages 1 and 2): bots leave it alone, even just looking
    const rest = this.pages().slice(2);
    if (!rest.length) return this.idle();
    const page = p && this.index(p.id) >= 2 && chance(0.7) ? p : pick(rest);
    this.goTo(page.id);
    for (let i = 0; i < 3; i++) await this.glide(page.id, rand(5, PAGE.w - 5), rand(5, PAGE.h - 5));
  }

  async look() {
    const all = this.pages().slice(2).flatMap((p) => p.elements.map((el) => ({ page: p, el })));
    if (!all.length) return this.wander();
    const { page, el } = pick(all);
    await this.approach(page, el);
    await sleep(rand(1200, 3000));
    this.select(null);
  }

  async follow() {
    // tag along behind someone (humans first): go to their page, hover near their cursor, look at what they look at
    // not onto the cover: a bot there would count as the second person the cover lock asks for
    const others = [...this.peers.entries()].filter(([id, p]) => id !== this.me && p.page && this.page(p.page) && this.index(p.page) >= 2);
    if (!others.length) return this.wander();
    const humans = others.filter(([, p]) => !isBotName(p.name));
    const [, who] = pick(humans.length && chance(0.75) ? humans : others);
    this.log('follows', who.name);
    const until = Date.now() + rand(4000, 9000) / SPEED;
    while (this.alive && Date.now() < until) {
      const p = [...this.peers.values()].find((x) => x === who) || who;
      if (!p.page || !this.page(p.page) || this.index(p.page) < 2) break;
      this.goTo(p.page);
      const c = p.cursor && (p.cursor.page || p.page) === p.page ? p.cursor : { x: PAGE.w / 2, y: PAGE.h / 2 };
      await this.glide(p.page, Math.max(2, Math.min(PAGE.w - 2, c.x + rand(-14, 14))), Math.max(2, Math.min(PAGE.h - 2, c.y + rand(-10, 18))), rand(300, 700));
      if (p.sel && chance(0.3) && this.find(p.sel)) this.select(p.sel);
      await sleep(rand(150, 500));
    }
    this.select(null);
  }

  // type text letter by letter into one of my text boxes, with the odd typo and backspace
  async type(id, pageId, words, { replace = false } = {}) {
    // a box just added shows up once the server echoes it: wait for it
    for (let i = 0; i < 40 && this.alive && !this.find(id); i++) await new Promise((r) => setTimeout(r, 50));
    this.pres = { ...this.pres, sel: id, editing: id };
    this.presence();
    let text = replace ? '' : this.find(id)?.el.props.text || '';
    if (replace && this.find(id)?.el.props.text) {
      // select-all-and-delete, the bot way: backspace a few times, then clear
      this.op({ t: 'el.update', page: pageId, id, patch: { props: { text: '' } } });
      await sleep(300);
    }
    if (text) text += chance(0.3) ? '\n' : ' ';
    const keys = 'qwertyuiopasdfghjklzxcvbnm';
    if (words.length > 60) {
      for (const word of words.split(/(?<=\s)/)) {
        if (!this.alive || !this.find(id)) break;
        text += word;
        this.op({ t: 'el.update', page: this.find(id).page.id, id, patch: { props: { text } } });
        await sleep(rand(90, 260));
      }
      words = '';
    }
    for (const ch of words) {
      if (!this.alive || !this.find(id)) break;
      if (chance(0.06) && /[a-z]/.test(ch)) {
        text += pick(keys);
        this.op({ t: 'el.update', page: this.find(id).page.id, id, patch: { props: { text } } });
        await sleep(rand(150, 400));
        text = text.slice(0, -1);
        this.op({ t: 'el.update', page: this.find(id).page.id, id, patch: { props: { text } } });
        await sleep(rand(100, 250));
      }
      text += ch;
      this.op({ t: 'el.update', page: this.find(id).page.id, id, patch: { props: { text } } });
      await sleep(ch === ' ' ? rand(120, 380) : rand(50, 200));
    }
    await sleep(500);
    this.pres = { ...this.pres, editing: null };
    this.presence();
  }

  async addText() {
    if (this.mine.size >= MAX_OWN) return this.remove();
    const page = this.workPage();
    if (!page) return this.wander(); // only the cover so far: nothing a bot may touch
    const big = chance(0.2);
    const w = big ? PAGE.w - 12 : pick([PAGE.w - 12, rand(30, PAGE.w - 12)]), h = big ? 12 : rand(18, 50);
    const at = this.placeOn(page, w, h);
    this.goTo(page.id);
    await this.glide(page.id, at.x + w / 2, at.y + h / 2);
    const el = this.addEl(page, {
      type: 'text', ...at, w: r1(w), h: r1(h),
      props: { text: '', font: pick(FONTS), size: big ? pick([14, 16, 18]) : pick(BODY_PT), ...(big ? { bold: true } : { align: pick(['left', 'left', 'justify']) }) },
    });
    this.log('writes');
    this.select(el.id);
    await sleep(300);
    const words = big ? pick([...HEADLINES, ...TITLES]).toLowerCase() : lorem(capacity(w, h, el.props.size));
    await this.type(el.id, page.id, words);
  }

  async retype() {
    const own = this.own('text');
    if (!own.length) return this.addText();
    const { page, el } = pick(own);
    await this.approach(page, el);
    await sleep(rand(300, 800));
    const replace = chance(0.35);
    this.log(replace ? 'rewrites' : 'adds to', 'a text');
    const room = capacity(el.w, el.h, el.props.size || 8) - (replace ? 0 : (el.props.text || '').length);
    // headings (bold, or bigger than body text) get a new title, a byline stays a byline, body text gets more lorem
    if (el.h < 6) return this.type(el.id, page.id, `by ${this.name}`, { replace: true });
    if (el.props.bold || (el.props.size || 8) >= 9) return this.type(el.id, page.id, pick(el.h < 10 ? TITLES : [...HEADLINES, ...TITLES]).toLowerCase(), { replace: true });
    await this.type(el.id, page.id, room > 40 ? lorem(room) : sentence(), { replace: replace || room <= 40 });
  }

  async addShape() {
    if (this.mine.size >= MAX_OWN) return this.remove();
    const page = this.workPage();
    if (!page) return this.wander(); // only the cover so far: nothing a bot may touch
    const shape = pick(SHAPES);
    const w = rand(10, 40), h = shape === 'line' ? 4 : rand(8, 35);
    const at = this.placeOn(page, w, h);
    this.goTo(page.id);
    await this.glide(page.id, at.x + w / 2, at.y + h / 2);
    const el = this.addEl(page, { type: 'shape', ...at, w: r1(w), h: r1(h), props: { shape, fill: pick(FILLS), stroke: 'transparent', sw: 0.5 } });
    this.log('draws a', shape);
    this.select(el.id);
    await sleep(rand(400, 900));
  }

  async addImage() {
    if (this.mine.size >= MAX_OWN) return this.remove();
    const page = this.workPage();
    if (!page) return this.wander(); // only the cover so far: nothing a bot may touch
    const pic = picture();
    const w = rand(30, PAGE.w - 12), h = (w * pic.ih) / pic.iw;
    const at = this.placeOn(page, w, h);
    this.goTo(page.id);
    await this.glide(page.id, at.x + w / 2, at.y + h / 2);
    const el = this.addEl(page, {
      type: 'image', ...at, w: r1(w), h: r1(h),
      props: { ...pic, fit: 'cover', look: pick(['gray', 'b/w', 'xerox']), dither: pick(DITHERS), dot: pick([0.3, 0.4, 0.6, 0.9]), threshold: Math.round(rand(40, 60)) },
    });
    this.log('places a picture, dither', el.props.dither);
    this.select(el.id);
    await sleep(rand(500, 1000));
  }

  async drag(target) {
    const own = this.own();
    if (!own.length) return this.addShape();
    const { page, el } = target || pick(own);
    if (this.lockedByOther(el.id)) return;
    await this.approach(page, el);
    const tx = r1(rand(2, PAGE.w - el.w - 2)), ty = r1(rand(2, PAGE.h - el.h - 2));
    const fx = el.x, fy = el.y, steps = 20;
    for (let i = 1; i <= steps && this.alive && this.find(el.id); i++) {
      const t = i / steps, e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const x = r1(fx + (tx - fx) * e), y = r1(fy + (ty - fy) * e);
      this.op({ t: 'el.update', page: this.find(el.id).page.id, id: el.id, patch: { x, y } });
      this.cursor = { x: x + el.w / 2, y: y + el.h / 2, page: this.find(el.id).page.id };
      this.presence();
      await sleep(45);
    }
  }

  // drag one of my elements over the fold onto the facing page, the way a person would
  async cross() {
    const own = this.own().filter(({ page }) => this.free(this.partner(page.id)));
    if (!own.length) return this.drag();
    const { page, el } = pick(own);
    if (this.lockedByOther(el.id)) return;
    const to = this.partner(page.id);
    const rightward = this.index(to.id) > this.index(page.id);
    await this.approach(page, el);
    this.log('drags across the fold');
    // slide towards the fold
    const edge = rightward ? PAGE.w - el.w / 2 : -el.w / 2;
    for (let i = 1; i <= 12 && this.find(el.id); i++) {
      const x = r1(el.x + ((edge - el.x) * i) / 12);
      this.op({ t: 'el.update', page: page.id, id: el.id, patch: { x } });
      this.cursor = { x: x + el.w / 2, y: el.y + el.h / 2, page: page.id };
      this.presence();
      await sleep(45);
    }
    if (!this.find(el.id)) return;
    // over it: hand it to the facing page, same spot on the paper
    const x = rightward ? edge - PAGE.w : edge + PAGE.w;
    this.op({ t: 'el.transfer', page: page.id, to: to.id, id: el.id });
    this.op({ t: 'el.update', page: to.id, id: el.id, patch: { x: r1(x), z: this.topZ(to) } });
    this.goTo(to.id);
    this.select(el.id);
    const tx = r1(rand(6, PAGE.w - el.w - 6));
    for (let i = 1; i <= 10 && this.find(el.id); i++) {
      const xx = r1(x + ((tx - x) * i) / 10);
      this.op({ t: 'el.update', page: to.id, id: el.id, patch: { x: xx } });
      this.cursor = { x: xx + el.w / 2, y: el.y + el.h / 2, page: to.id };
      this.presence();
      await sleep(45);
    }
  }

  async restyle() {
    const own = this.own();
    if (!own.length) return this.addShape();
    const { page, el } = pick(own);
    if (this.lockedByOther(el.id)) return;
    await this.approach(page, el);
    await sleep(rand(400, 900));
    let patch;
    if (el.type === 'text') {
      patch = pick([
        // sizes stay within their kind, so text keeps fitting its box
        { props: { size: (el.props.size || 8) < 9 ? pick(BODY_PT.filter((s) => s <= (el.props.size || 8))) || 6.5 : el.props.size } },
        { props: { align: pick(['left', 'center', 'right']) } },
        { props: { upper: !el.props.upper } },
        { props: { bg: chance(0.5) ? '#000000' : 'transparent', color: chance(0.5) ? '#ffffff' : '#000000' } },
        { rot: Math.round(rand(-8, 8)) },
      ]);
    } else if (el.type === 'image') {
      patch = pick([
        { props: { dither: pick(DITHERS) } },
        { props: { dot: pick([0.25, 0.4, 0.6, 1, 1.5]) } },
        { props: { threshold: Math.round(rand(30, 70)) } },
        { props: { look: pick(['gray', 'b/w', 'xerox']) } },
        { props: { paper: !(el.props.paper ?? true) } },
      ]);
    } else {
      patch = pick([
        { props: { fill: pick(FILLS) } },
        { props: { shape: pick(SHAPES) } },
        { rot: Math.round(rand(-30, 30)) },
        { w: r1(Math.max(8, el.w * rand(0.75, 1.3))), h: r1(Math.max(4, el.h * rand(0.75, 1.3))) },
      ]);
    }
    this.log('restyles a', el.type, JSON.stringify(patch));
    this.op({ t: 'el.update', page: page.id, id: el.id, patch });
  }

  async duplicate() {
    const own = this.own();
    if (!own.length || this.mine.size >= MAX_OWN) return this.restyle();
    const { page, el } = pick(own);
    await this.approach(page, el);
    await sleep(rand(300, 700));
    const copy = this.addEl(page, { ...structuredClone(el), id: BOT_EL + uid(), x: r1(Math.min(PAGE.w - el.w, el.x + 5)), y: r1(Math.min(PAGE.h - el.h, el.y + 5)), z: this.topZ(page) });
    this.log('duplicates a', el.type);
    this.select(copy.id);
    await sleep(300);
    if (chance(0.6)) await this.drag({ page, el: copy });
  }

  async layer() {
    const own = this.own();
    if (!own.length) return this.look();
    const { page, el } = pick(own);
    await this.approach(page, el);
    await sleep(rand(300, 700));
    const z = chance(0.5) ? this.topZ(page) : Math.min(0, ...page.elements.map((e) => e.z || 0)) - 1;
    this.log('sends a', el.type, z > 0 ? 'to the front' : 'to the back');
    this.op({ t: 'el.update', page: page.id, id: el.id, patch: { z } });
  }

  async remove() {
    const own = this.own();
    if (!own.length) return this.wander();
    const { page, el } = pick(own);
    if (this.lockedByOther(el.id)) return;
    await this.approach(page, el);
    await sleep(rand(500, 1200));
    this.log('deletes a', el.type);
    this.op({ t: 'el.remove', page: page.id, id: el.id });
    this.mine.delete(el.id);
    this.select(null);
  }

  // add a spread (two pages) after some spread and lay it out: a headline, a shape, maybe a picture
  async addSpread() {
    if (this.ownSpreads().length >= MAX_SPREADS || this.pages().length >= MAX_PAGES - 2) return this.moveSpread();
    const spreads = this.pages().length / 2;
    const s = spreads > 1 ? Math.floor(rand(1, spreads)) : 0; // after any spread but the cover, while there is one
    const after = this.pages()[s * 2 + 1]?.id || this.pages()[this.pages().length - 1].id;
    const k = uid();
    const ids = [`${PAGE_PREFIX}${k}-a`, `${PAGE_PREFIX}${k}-b`];
    // walk over to the "add spread" spot: the end of that spread
    const anchor = this.page(after);
    if (this.index(anchor.id) >= 2) { // the cover is left alone, even for walking past
      this.goTo(anchor.id);
      await this.glide(anchor.id, PAGE.w - 10, PAGE.h - 4);
    }
    await sleep(rand(300, 700));
    this.op({ t: 'page.add', id: ids[0], after });
    this.op({ t: 'page.add', id: ids[1], after: ids[0] });
    this.spreads.push(ids);
    this.log('adds a spread after', s === 0 ? 'the cover' : `spread ${s + 1}`);
    await sleep(500);
    const [a, b] = ids.map((id) => this.page(id));
    if (!a || !b) return;
    // an article: headline and a byline on the left page, body text running on to the right page,
    // sometimes with a subheading or a picture. Everything stays inside the 6 mm margin.
    const M = 6, W = PAGE.w - 2 * M, pt = pick(BODY_PT);
    this.goTo(a.id);
    await this.glide(a.id, PAGE.w / 2, 12);
    const head = this.addEl(a, { type: 'text', x: M, y: M + 1, w: W, h: 16, props: { text: '', font: 'Comic Code', size: pick([13, 14, 16]), bold: true, leading: 1.05 } }, { keep: true });
    this.select(head.id);
    await this.type(head.id, a.id, pick([...HEADLINES, ...TITLES]).toLowerCase());
    const by = this.addEl(a, { type: 'text', x: M, y: M + 18, w: W, h: 4, props: { text: '', font: 'Comic Code', size: 5.5, italic: true, color: '#000000' } }, { keep: true });
    await this.type(by.id, a.id, `by ${this.name}`);
    const body1 = this.addEl(a, { type: 'text', x: M, y: M + 25, w: W, h: PAGE.h - 2 * M - 25, props: { text: '', font: 'Comic Code', size: pt, align: 'justify' } }, { keep: true });
    this.select(body1.id);
    await this.type(body1.id, a.id, lorem(capacity(W, PAGE.h - 2 * M - 25, pt)));
    this.goTo(b.id);
    await this.glide(b.id, PAGE.w / 2, PAGE.h / 3);
    let y = M + 1;
    if (chance(0.45)) {
      const pic = picture();
      const ph = r1(Math.min(40, (W * pic.ih) / pic.iw));
      this.addEl(b, { type: 'image', x: M, y, w: W, h: ph, props: { ...pic, fit: 'cover', look: 'gray', dither: pick(DITHERS.slice(0, 4)), dot: 0.5 } }, { keep: true });
      y += ph + 4;
    } else if (chance(0.6)) {
      const sub = this.addEl(b, { type: 'text', x: M, y, w: W, h: 7, props: { text: '', font: 'Comic Code', size: 9, bold: true } }, { keep: true });
      await this.type(sub.id, b.id, pick(TITLES));
      y += 9;
    }
    const body2 = this.addEl(b, { type: 'text', x: M, y, w: W, h: PAGE.h - M - y, props: { text: '', font: 'Comic Code', size: pt, align: 'justify' } }, { keep: true });
    this.select(body2.id);
    await this.type(body2.id, b.id, lorem(capacity(W, PAGE.h - M - y, pt)));
    this.select(null);
    await sleep(rand(400, 900));
  }

  // move one of my spreads up or down (never before the cover)
  async moveSpread() {
    const own = this.ownSpreads();
    if (!own.length) return this.look();
    const [a, b] = pick(own);
    const from = this.index(a) / 2;
    const count = this.pages().length / 2;
    const choices = [from - 1, from + 1].filter((t) => t >= 1 && t < count);
    if (!choices.length) return;
    const to = pick(choices);
    this.goTo(a);
    await this.glide(a, PAGE.w - 8, 4, rand(300, 600));
    await sleep(rand(300, 700));
    const moves = [[a, to * 2], [b, to * 2 + 1]];
    if (from < to) moves.reverse();
    for (const [id, index] of moves) this.op({ t: 'page.move', id, index: Math.min(index, this.pages().length - 1) });
    this.log('moves its spread', from < to ? 'down' : 'up');
    await sleep(400);
  }

  // delete one of my spreads, but only while nothing but bot elements is on it
  async removeSpread() {
    // a finished article stays a while: only spreads at the limit, and only the oldest, get deleted
    if (this.ownSpreads().length < MAX_SPREADS) return this.look();
    const own = this.ownSpreads().filter((pair) => pair.every((id) => this.page(id)?.elements.every(isBotEl))).slice(0, 1);
    if (!own.length) return this.look();
    const pair = pick(own);
    this.goTo(pair[0]);
    await this.glide(pair[0], PAGE.w - 6, 4, rand(400, 800));
    await sleep(rand(600, 1200));
    for (const id of pair) {
      for (const el of this.page(id)?.elements || []) this.mine.delete(el.id);
      this.op({ t: 'page.remove', id });
    }
    this.spreads = this.spreads.filter((p) => p !== pair);
    this.log('deletes its spread');
    if (this.pages()[2]) this.goTo(this.pages()[2].id);
  }

  async idle() {
    this.cursor = null;
    this.presence();
    await sleep(rand(1500, 4000));
  }

  // away, like a person whose tab is in the background: no cursor, a grey dot in the people list, not counted as online
  setAway(away) {
    this.away = away;
    this.pres = { ...this.pres, away, sel: away ? null : this.pres?.sel };
    if (away) this.cursor = null;
    this.presence();
  }

  async run() {
    const weights = Object.entries(PERSONALITIES[this.kind]).filter(([, w]) => w > 0);
    const total = weights.reduce((s, [, w]) => s + w, 0);
    while (this.alive && !this.leaving) {
      if (this.away) {
        await sleep(rand(1000, 2000));
        // now and then an away bot comes back (the overall mix of active and away is kept in the main loop)
        if (this.away && chance(0.02)) this.setAway(false);
        continue;
      }
      let r = Math.random() * total, act = weights[0][0];
      for (const [name, w] of weights) if ((r -= w) < 0) { act = name; break; }
      try { await this[act](); } catch (e) { console.error(`[${this.name}] ${act}: ${e.message}`); }
      await sleep(rand(300, 1500));
    }
  }

  // remove what this bot made (its spreads only while they hold nothing but bot elements), then leave
  async leave() {
    this.leaving = true;
    await sleep(400); // let an op already in flight come back, so it is cleaned up too
    for (const { page, el } of this.own()) this.op({ t: 'el.remove', page: page.id, id: el.id });
    await sleep(300);
    for (const pair of this.spreads) {
      if (pair.every((id) => !this.page(id) || this.page(id).elements.every(isBotEl))) {
        for (const id of pair) if (this.page(id)) this.op({ t: 'page.remove', id });
      }
    }
    this.mine.clear();
    this.spreads = [];
    await sleep(300);
    this.alive = false;
    this.ws.close();
  }
}

// ---------------------------------------------------------------------------

async function cleanLeftovers(zid) {
  const b = new Bot('cleaner', zid);
  await b.connect();
  // leftovers on the cover too: the cleanup counts as a drag there (the cover is otherwise locked for anyone alone)
  b.send({ t: 'presence', p: { name: 'cleaner', drag: true } });
  let els = 0, pages = 0;
  for (const p of b.zine.pages) for (const el of p.elements) if (isBotEl(el)) { b.op({ t: 'el.remove', page: p.id, id: el.id }); els++; }
  await sleep(400);
  // bot pages go in pairs, and only while nothing but bot elements is left on them
  for (const p of [...b.zine.pages]) {
    if (isBotPage(p) && p.elements.every(isBotEl) && b.zine.pages.length > 2) { b.op({ t: 'page.remove', id: p.id }); pages++; }
  }
  await sleep(400);
  b.ws.close();
  return { els, pages };
}

const zid = await zineId();
const left = await cleanLeftovers(zid);
if (left.els || left.pages) console.log(`removed leftovers of an earlier run: ${left.els} element${left.els === 1 ? '' : 's'}, ${left.pages} page${left.pages === 1 ? '' : 's'}`);
if (CLEAN_ONLY) process.exit(0);

const bots = new Set();
const used = new Set();
function freeName() {
  const free = NAMES.filter((n) => !used.has(n));
  if (!free.length) return null; // all names are taken: nobody more turns up
  const n = pick(free);
  used.add(n);
  return n;
}
// cursor themes already on the server: most bots pick one, so different cursors show up
let themes = [];
try { themes = (await fetch(withKey(`${BASE}/api/cursors/installed`)).then((r) => r.json())).map((t) => t.slug); } catch { /* older server */ }

async function arrive() {
  const name = freeName();
  if (!name) return null;
  const b = new Bot(name, zid);
  if (themes.length && chance(0.7)) b.cur = pick(themes);
  await b.connect();
  bots.add(b);
  b.run();
  return b;
}
async function depart(b) {
  bots.delete(b);
  await b.leave();
  used.delete(b.name);
}

// about a third of the bots are away (tab in the background) at any time
const AWAY_SHARE = 0.35;
for (let i = 0; i < Math.min(BOTS, NAMES.length); i++) {
  const b = await arrive();
  if (!b) break;
  if (i % 3 === 2) b.setAway(true);
  await sleep(rand(300, 900)); // one after another
}
// keep the mix: when too few are away, an active bot drifts off; when too many, one comes back
(async function awayMix() {
  while (true) {
    await sleep(rand(20_000, 40_000));
    const all = [...bots].filter((b) => !b.leaving);
    const away = all.filter((b) => b.away);
    const want = Math.round(all.length * AWAY_SHARE);
    if (away.length < want) pick(all.filter((b) => !b.away))?.setAway(true);
    else if (away.length > want) pick(away)?.setAway(false);
    else if (away.length && chance(0.5)) { const back = pick(away), off = pick(all.filter((b) => !b.away)); back.setAway(false); off?.setAway(true); }
  }
})();
console.log(`${bots.size} bot${bots.size === 1 ? '' : 's'} in ${BASE}: ${[...bots].map((b) => `${b.name} (${b.kind})`).join(', ')}${STEADY ? '' : ' (coming and going)'} — Ctrl-C to send them home`);

// now and then someone leaves and someone else turns up, so joins and leaves get exercised too
let leaving = false;
if (!STEADY) {
  (async function churn() {
    while (!leaving) {
      await sleep(rand(45_000, 90_000));
      if (leaving || !bots.size) continue;
      const b = pick([...bots]);
      console.log(`${b.name} leaves`);
      await depart(b);
      await sleep(rand(3000, 12000));
      if (leaving) break;
      const n = await arrive();
      if (n) console.log(`${n.name} (${n.kind}) arrives`);
    }
  })();
}

async function stop() {
  if (leaving) return;
  leaving = true;
  console.log('\nbots leaving, cleaning up their elements and spreads…');
  await Promise.all([...bots].map((b) => depart(b)));
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
if (MINUTES) setTimeout(stop, (MINUTES * 60_000) / 1);
