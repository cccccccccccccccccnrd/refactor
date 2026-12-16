// Shared choreography for scripted bots and the CLI simulator. The adapter supplies the
// live zine, peers, presence() and op(); scripts never get access to these internals.
import zlib from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { FORMATS } from '../../public/core.js';
const { PERSONALITIES, BEHAVIORS, ACTIONS } = await import('./personalities.js' + new URL(import.meta.url).search);
export { PERSONALITIES, ACTIONS };

// one bot per name: the plain names first, then the same names with 161, 17 or 1337 added (lilnet1337)
const BASE_NAMES = ['lilnet', 'twin', 'snuk', 'maci', 'guapi', 'emoxy', 'anti', 'gumo', 'e2', 'swamp', 'arr'];
const NUMBERED = BASE_NAMES.flatMap((n) => ['161', '17', '1337'].map((k) => n + k));
export const MAX_BOTS = 24; // at most this many at once
export function freeName(used) {
  if (used.size >= MAX_BOTS) return null;
  let free = BASE_NAMES.filter((n) => !used.has(n));
  if (!free.length) free = NUMBERED.filter((n) => !used.has(n));
  return pick(free);
}

export function isBotName(name) {
  const n = String(name || '');
  return BASE_NAMES.includes(n) || BASE_NAMES.includes(n.replace(/\d+$/, '')) || NUMBERED.includes(n) || n.startsWith('bot ');
}

const MAX_OWN = 10; // elements a bot keeps at most (an article spread alone is up to 6)
const MAX_SPREADS = 2; // spreads a bot keeps at most
const MAX_PAGES = 40; // bots stop adding spreads beyond this

// lorem ipsum for paragraphs and articles
const LOREM = ('lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua '
  + 'ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat duis aute irure dolor in '
  + 'reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt in '
  + 'culpa qui officia deserunt mollit anim id est laborum').split(' ');
const TITLES = ['lorem ipsum', 'dolor sit amet', 'consectetur', 'magna aliqua', 'ex ea commodo', 'velit esse', 'nulla pariatur', 'in culpa'];
const BODY_PT = [5, 5.5, 6, 6.5]; // small print, like a book: never over 6.5 pt
const HEADLINES = ['REFACTOR', 'NOISE', 'CUT & PASTE', '40C3', 'FREE THE BITS', 'HACK THE PRINT', 'ZINE OR DIE', 'XEROX ME', 'NO SIGNAL', 'LOOP'];
const SHAPES = ['rect', 'ellipse', 'burst', 'line'];
// the printer prints black only: black, and white (paper)
const BW = ['#000000', '#ffffff'];
const FILLS = [...BW, '#000000'];
const DITHERS = ['floyd', 'atkinson', 'bayer', 'halftone', 'threshold', 'off'];
const FONTS = ['Comic Code'];

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const chance = (p) => Math.random() < p;
const uid = () => Math.random().toString(36).slice(2, 10);
const r1 = (v) => Math.round(v * 2) / 2;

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

export class BotActions {
  constructor(name, prefix, speed = 1) {
    this.name = name;
    this.kind = pick(Object.keys(PERSONALITIES));
    this.prefix = prefix;
    this.speed = speed;
    this.mine = new Set(); // element ids this bot made
    this.spreads = []; // [pageIdA, pageIdB] pairs this bot added
    this.cursor = null; // {x, y, page}
    this.pres = { page: null, sel: null, editing: null };
    this.alive = true;
  }

  log() {}
  sleep(ms) { return delay(ms / this.speed, undefined, { signal: this.signal }); }
  human(p) { return !p.virtual; }

  async act(action) {
    await this[action]();
    if (Object.hasOwn(BEHAVIORS.writer, action)) await this.sleep(rand(300, 1500));
  }

  // away, like a person whose tab is in the background: no cursor, a grey dot in the people list, not counted as online
  setAway(away) {
    this.away = away;
    this.pres = { ...this.pres, away, sel: away ? null : this.pres?.sel };
    if (away) this.cursor = null;
    this.presence();
  }

  choose(weights) {
    const choices = ACTIONS.filter(name => Number.isFinite(weights?.[name]) && weights[name] > 0);
    if (!choices.length) throw new Error('Give at least one action a positive weight.');
    const weight = name => weights[name] * (name === this.lastBehavior ? 0.25 : 1);
    let r = Math.random() * choices.reduce((sum, name) => sum + weight(name), 0);
    const action = choices.find(name => (r -= weight(name)) < 0) || choices[0];
    this.lastBehavior = Object.hasOwn(BEHAVIORS.writer, action) ? action : null;
    return action;
  }

  async run() {
    while (this.alive) {
      if (this.away) {
        await this.sleep(rand(1000, 2000));
        // now and then an away bot comes back (the overall mix of active and away is kept in the main loop)
        if (this.away && chance(0.02)) this.setAway(false);
        continue;
      }
      const act = this.choose(BEHAVIORS[this.kind]);
      try {
        await this.act(act);
      } catch (e) {
        if (!this.alive) return;
        console.error(`[${this.name}] ${act}: ${e.message}`);
      }
    }
  }

  // --- what the bot sees
  get size() { return FORMATS[this.zine.format] || FORMATS.A6; }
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
  lockedByOther(id) {
    for (const [peer, p] of this.peers) if (peer !== this.me && p.editing === id) return true;
    return false;
  }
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
      await this.sleep(33);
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
    return { x: r1(rand(6, Math.max(6, this.size.w - w - 6))), y: r1(rand(6, Math.max(6, this.size.h - h - 6))) };
  }
  // pages a bot likes to work on: its own spreads first, then anywhere
  // pages holding an article (anyone's) are left as they are
  // and the cover (pages 1 and 2) is locked for anyone alone: bots leave it be
  free(page) { return !!page && this.index(page.id) >= 2 && !page.elements.some((e) => e.props?.article); }
  workPage() {
    const current = this.page(this.pres.page);
    if (this.free(current) && chance(0.8)) return current;
    const own = this.ownSpreads().flat().map((id) => this.page(id)).filter((p) => this.free(p));
    if (own.length && chance(0.6)) return pick(own);
    const free = this.pages().filter((p) => this.free(p));
    const rest = free.length ? free : this.pages().slice(2);
    return rest.length ? pick(rest) : null;
  }
  // keep: part of an article spread, left alone afterwards (not dragged, restyled or rewritten; it goes with its spread)
  addEl(page, el, { keep = false } = {}) {
    const full = { rot: 0, z: this.topZ(page), ...el, by: this.name, id: this.prefix + uid() };
    if (keep) full.props = { ...full.props, article: true };
    this.op({ t: 'el.add', page: page.id, el: full });
    if (!keep) this.mine.add(full.id);
    return full;
  }

  // ---------------------------------------------------------------------------
  // things to do

  // Keep the focus by ID; a collaborator can take over an object during any pause.
  recent(type) {
    const own = this.own(type).filter(({ el }) => !this.lockedByOther(el.id));
    return own.find(item => item.el.id === this.focus) ||
      own.findLast(item => item.page.id === this.pres.page) || own.at(-1);
  }

  focused() {
    if (this.mine.has(this.focus) && !this.lockedByOther(this.focus)) return this.find(this.focus);
  }

  async writeArticle() {
    if (this.ownSpreads().length < MAX_SPREADS && this.pages().length < MAX_PAGES - 2 &&
        (this.pages().length === 2 || chance(this.kind === 'writer' ? 0.3 : 0.1))) {
      return this.addSpread();
    }
    const previous = this.recent('text');
    if (this.mine.size < MAX_OWN && (!previous || chance(0.6))) await this.addText();
    else if (previous) await this.approach(previous.page, previous.el);
    else return this.explore();
    this.focus = this.pres.sel;
    await this.sleep(rand(1200, 3200));
    const target = this.focused();
    if (target) {
      if (chance(0.6)) await this.retype(target);
      else await this.restyle(target);
    }
    this.select(null);
  }

  async designLayout() {
    if (!this.pages().some(page => this.free(page)) && this.ownSpreads().length < MAX_SPREADS) {
      const pair = [this.prefix + uid(), this.prefix + uid()];
      if (this.addPair(pair, this.pages().at(-1).id)) await this.sleep(500);
    }
    const previous = this.recent();
    if (this.mine.size < MAX_OWN && (!previous || previous.el.type === 'text' || chance(0.65))) {
      if (chance(0.7)) await this.addShape();
      else await this.addImage();
    } else if (previous) await this.approach(previous.page, previous.el);
    else return this.explore();
    this.focus = this.pres.sel;
    await this.sleep(rand(400, 1200));
    const target = this.focused();
    if (target) await this.drag(target);
    await this.sleep(rand(500, 1400));
    const moved = this.focused();
    if (moved && this.mine.size < MAX_OWN && chance(this.kind === 'designer' ? 0.6 : 0.35)) {
      await this.duplicate(moved);
      this.focus = this.pres.sel;
    }
    const final = this.focused();
    if (final) await this.restyle(final);
    this.select(null);
  }

  async explore() {
    await this.wander();
    await this.sleep(rand(300, 1500));
    await this.look(this.pres.page);
  }

  async socialize() {
    await this.follow();
    await this.sleep(rand(300, 1500));
    await this.look(this.pres.page);
  }

  async wander() {
    const p = this.pres.page ? this.page(this.pres.page) : null;
    // never the cover (pages 1 and 2): bots leave it alone, even just looking
    const rest = this.pages().slice(2);
    if (!rest.length) return this.idle();
    const page = p && this.index(p.id) >= 2 && chance(0.7) ? p : pick(rest);
    this.goTo(page.id);
    for (let i = 0; i < 3; i++) await this.glide(page.id, rand(5, this.size.w - 5), rand(5, this.size.h - 5));
  }

  async look(pageId) {
    const pages = this.pages().slice(2).filter(page => !pageId || page.id === pageId);
    const all = pages.flatMap((p) => p.elements.map((el) => ({ page: p, el })));
    if (!all.length) return pageId ? this.sleep(rand(800, 2000)) : this.wander();
    const { page, el } = pick(all);
    await this.approach(page, el);
    await this.sleep(rand(1200, 3000));
    this.select(null);
  }

  async follow() {
    // tag along behind someone (humans first): go to their page, hover near their cursor, look at what they look at
    // not onto the cover: a bot there would count as the second person the cover lock asks for
    const others = [...this.peers.entries()].filter(([id, p]) => id !== this.me && !p.away && p.page && this.page(p.page) && this.index(p.page) >= 2);
    if (!others.length) return this.wander();
    const humans = others.filter(([, p]) => this.human(p));
    const [who, peer] = pick(humans.length && chance(0.75) ? humans : others);
    this.log('follows', peer.name);
    const until = Date.now() + rand(4000, 9000) / this.speed;
    while (this.alive && Date.now() < until) {
      const p = this.peers.get(who);
      if (!p?.page || p.away || !this.page(p.page) || this.index(p.page) < 2) break;
      this.goTo(p.page);
      const c = p.cursor && (p.cursor.page || p.page) === p.page ? p.cursor : { x: this.size.w / 2, y: this.size.h / 2 };
      await this.glide(p.page, Math.max(2, Math.min(this.size.w - 2, c.x + rand(-14, 14))), Math.max(2, Math.min(this.size.h - 2, c.y + rand(-10, 18))), rand(300, 700));
      if (p.sel && chance(0.3) && this.find(p.sel)) this.select(p.sel);
      await this.sleep(rand(150, 500));
    }
    this.select(null);
  }

  // type text letter by letter into one of my text boxes, with the odd typo and backspace
  async type(id, pageId, words, { replace = false } = {}) {
    // a box just added shows up once the server echoes it: wait for it
    for (let i = 0; i < 40 && this.alive && !this.find(id); i++) await this.sleep(50);
    this.pres = { ...this.pres, sel: id, editing: id };
    this.presence();
    let text = replace ? '' : this.find(id)?.el.props.text || '';
    if (replace && this.find(id)?.el.props.text) {
      // select-all-and-delete, the bot way: backspace a few times, then clear
      this.op({ t: 'el.update', page: pageId, id, patch: { props: { text: '' } } });
      await this.sleep(300);
    }
    if (text) text += chance(0.3) ? '\n' : ' ';
    const keys = 'qwertyuiopasdfghjklzxcvbnm';
    if (words.length > 60) {
      for (const word of words.split(/(?<=\s)/)) {
        if (!this.alive || !this.find(id)) break;
        text += word;
        this.op({ t: 'el.update', page: this.find(id).page.id, id, patch: { props: { text } } });
        await this.sleep(rand(90, 260));
      }
      words = '';
    }
    for (const ch of words) {
      if (!this.alive || !this.find(id)) break;
      if (chance(0.06) && /[a-z]/.test(ch)) {
        text += pick(keys);
        this.op({ t: 'el.update', page: this.find(id).page.id, id, patch: { props: { text } } });
        await this.sleep(rand(150, 400));
        text = text.slice(0, -1);
        this.op({ t: 'el.update', page: this.find(id).page.id, id, patch: { props: { text } } });
        await this.sleep(rand(100, 250));
      }
      text += ch;
      this.op({ t: 'el.update', page: this.find(id).page.id, id, patch: { props: { text } } });
      await this.sleep(ch === ' ' ? rand(120, 380) : rand(50, 200));
    }
    await this.sleep(500);
    this.pres = { ...this.pres, editing: null };
    this.presence();
  }

  async addText(message) {
    if (this.mine.size >= MAX_OWN) return this.look();
    const page = this.workPage();
    if (!page) return this.wander(); // only the cover so far: nothing a bot may touch
    const big = chance(0.2);
    const w = big ? this.size.w - 12 : pick([this.size.w - 12, rand(30, this.size.w - 12)]), h = big ? 12 : rand(18, 50);
    const at = this.placeOn(page, w, h);
    this.goTo(page.id);
    await this.glide(page.id, at.x + w / 2, at.y + h / 2);
    const el = this.addEl(page, {
      type: 'text', ...at, w: r1(w), h: r1(h),
      props: { text: '', font: pick(FONTS), size: big ? pick([14, 16, 18]) : pick(BODY_PT), ...(big ? { bold: true } : { align: pick(['left', 'left', 'justify']) }) },
    });
    this.log('writes');
    this.select(el.id);
    await this.sleep(300);
    const words = message ?? (big ? pick([...HEADLINES, ...TITLES]).toLowerCase() : lorem(capacity(w, h, el.props.size)));
    await this.type(el.id, page.id, words);
  }

  async retype(target) {
    const own = this.own('text');
    if (!own.length) return this.addText();
    const { page, el } = target || pick(own);
    await this.approach(page, el);
    await this.sleep(rand(300, 800));
    const replace = chance(0.35);
    this.log(replace ? 'rewrites' : 'adds to', 'a text');
    const room = capacity(el.w, el.h, el.props.size || 8) - (replace ? 0 : (el.props.text || '').length);
    // headings (bold, or bigger than body text) get a new title, a byline stays a byline, body text gets more lorem
    if (el.h < 6) return this.type(el.id, page.id, `by ${this.name}`, { replace: true });
    if (el.props.bold || (el.props.size || 8) >= 9) return this.type(el.id, page.id, pick(el.h < 10 ? TITLES : [...HEADLINES, ...TITLES]).toLowerCase(), { replace: true });
    await this.type(el.id, page.id, room > 40 ? lorem(room) : sentence(), { replace: replace || room <= 40 });
  }

  async addShape() {
    if (this.mine.size >= MAX_OWN) return this.look();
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
    await this.sleep(rand(400, 900));
  }

  async addImage() {
    if (this.mine.size >= MAX_OWN) return this.look();
    const page = this.workPage();
    if (!page) return this.wander(); // only the cover so far: nothing a bot may touch
    const pic = picture();
    const w = rand(30, this.size.w - 12), h = (w * pic.ih) / pic.iw;
    const at = this.placeOn(page, w, h);
    this.goTo(page.id);
    await this.glide(page.id, at.x + w / 2, at.y + h / 2);
    const el = this.addEl(page, {
      type: 'image', ...at, w: r1(w), h: r1(h),
      props: { ...pic, fit: 'cover', look: pick(['gray', 'b/w', 'xerox']), dither: pick(DITHERS), dot: pick([0.3, 0.4, 0.6, 0.9]), threshold: Math.round(rand(40, 60)) },
    });
    this.log('places a picture, dither', el.props.dither);
    this.select(el.id);
    await this.sleep(rand(500, 1000));
  }

  async drag(target) {
    const own = this.own();
    if (!own.length) return this.addShape();
    const { page, el } = target || pick(own);
    if (this.lockedByOther(el.id)) return;
    await this.approach(page, el);
    const tx = r1(rand(2, this.size.w - el.w - 2)), ty = r1(rand(2, this.size.h - el.h - 2));
    const fx = el.x, fy = el.y, steps = 20;
    for (let i = 1; i <= steps && this.alive && this.find(el.id); i++) {
      const t = i / steps, e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const x = r1(fx + (tx - fx) * e), y = r1(fy + (ty - fy) * e);
      this.op({ t: 'el.update', page: this.find(el.id).page.id, id: el.id, patch: { x, y } });
      this.cursor = { x: x + el.w / 2, y: y + el.h / 2, page: this.find(el.id).page.id };
      this.presence();
      await this.sleep(45);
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
    const edge = rightward ? this.size.w - el.w / 2 : -el.w / 2;
    for (let i = 1; i <= 12 && this.find(el.id); i++) {
      const x = r1(el.x + ((edge - el.x) * i) / 12);
      this.op({ t: 'el.update', page: page.id, id: el.id, patch: { x } });
      this.cursor = { x: x + el.w / 2, y: el.y + el.h / 2, page: page.id };
      this.presence();
      await this.sleep(45);
    }
    if (!this.find(el.id)) return;
    // over it: hand it to the facing page, same spot on the paper
    const x = rightward ? edge - this.size.w : edge + this.size.w;
    this.op({ t: 'el.transfer', page: page.id, to: to.id, id: el.id });
    this.op({ t: 'el.update', page: to.id, id: el.id, patch: { x: r1(x), z: this.topZ(to) } });
    this.goTo(to.id);
    this.select(el.id);
    const tx = r1(rand(6, this.size.w - el.w - 6));
    for (let i = 1; i <= 10 && this.find(el.id); i++) {
      const xx = r1(x + ((tx - x) * i) / 10);
      this.op({ t: 'el.update', page: to.id, id: el.id, patch: { x: xx } });
      this.cursor = { x: xx + el.w / 2, y: el.y + el.h / 2, page: to.id };
      this.presence();
      await this.sleep(45);
    }
  }

  async restyle(target) {
    const own = this.own();
    if (!own.length) return this.addShape();
    const { page, el } = target || pick(own);
    if (this.lockedByOther(el.id)) return;
    await this.approach(page, el);
    await this.sleep(rand(400, 900));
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

  async duplicate(target) {
    const own = this.own();
    if (!own.length || this.mine.size >= MAX_OWN) return this.restyle();
    const { page, el } = target || pick(own);
    await this.approach(page, el);
    await this.sleep(rand(300, 700));
    if (!this.mine.has(el.id) || !this.find(el.id) || this.lockedByOther(el.id)) return;
    const copy = this.addEl(page, { ...structuredClone(el), x: r1(Math.min(this.size.w - el.w, el.x + 5)), y: r1(Math.min(this.size.h - el.h, el.y + 5)), z: this.topZ(page) });
    this.log('duplicates a', el.type);
    this.select(copy.id);
    await this.sleep(300);
    if (chance(0.6)) await this.drag({ page, el: copy });
  }

  async layer() {
    const own = this.own();
    if (!own.length) return this.look();
    const { page, el } = pick(own);
    await this.approach(page, el);
    await this.sleep(rand(300, 700));
    const z = chance(0.5) ? this.topZ(page) : Math.min(0, ...page.elements.map((e) => e.z || 0)) - 1;
    this.log('sends a', el.type, z > 0 ? 'to the front' : 'to the back');
    this.op({ t: 'el.update', page: page.id, id: el.id, patch: { z } });
  }

  // add a spread (two pages) after some spread and lay it out: a headline, a shape, maybe a picture
  async addSpread() {
    if (this.ownSpreads().length >= MAX_SPREADS || this.pages().length >= MAX_PAGES - 2) {
      return PERSONALITIES[this.kind].moveSpread > 0 ? this.moveSpread() : this.look();
    }
    const spreads = this.pages().length / 2;
    const s = spreads > 1 ? Math.floor(rand(1, spreads)) : 0; // after any spread but the cover, while there is one
    const after = this.pages()[s * 2 + 1]?.id || this.pages()[this.pages().length - 1].id;
    const k = uid();
    const ids = [`${this.prefix}${k}-a`, `${this.prefix}${k}-b`];
    // walk over to the "add spread" spot: the end of that spread
    const anchor = this.page(after);
    if (this.index(anchor.id) >= 2) { // the cover is left alone, even for walking past
      this.goTo(anchor.id);
      await this.glide(anchor.id, this.size.w - 10, this.size.h - 4);
    }
    await this.sleep(rand(300, 700));
    if (!this.addPair(ids, after)) return;
    this.log('adds a spread after', s === 0 ? 'the cover' : `spread ${s + 1}`);
    await this.sleep(500);
    const [a, b] = ids.map((id) => this.page(id));
    if (!a || !b) return;
    // an article: headline and a byline on the left page, body text running on to the right page,
    // sometimes with a subheading or a picture. Everything stays inside the 6 mm margin.
    const M = 6, W = this.size.w - 2 * M, pt = pick(BODY_PT);
    this.goTo(a.id);
    await this.glide(a.id, this.size.w / 2, 12);
    const head = this.addEl(a, { type: 'text', x: M, y: M + 1, w: W, h: 16, props: { text: '', font: 'Comic Code', size: pick([13, 14, 16]), bold: true, leading: 1.05 } }, { keep: true });
    this.select(head.id);
    await this.type(head.id, a.id, pick([...HEADLINES, ...TITLES]).toLowerCase());
    const by = this.addEl(a, { type: 'text', x: M, y: M + 18, w: W, h: 4, props: { text: '', font: 'Comic Code', size: 5.5, italic: true, color: '#000000' } }, { keep: true });
    await this.type(by.id, a.id, `by ${this.name}`);
    const body1 = this.addEl(a, { type: 'text', x: M, y: M + 25, w: W, h: this.size.h - 2 * M - 25, props: { text: '', font: 'Comic Code', size: pt, align: 'justify' } }, { keep: true });
    this.select(body1.id);
    await this.type(body1.id, a.id, lorem(capacity(W, this.size.h - 2 * M - 25, pt)));
    this.goTo(b.id);
    await this.glide(b.id, this.size.w / 2, this.size.h / 3);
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
    const body2 = this.addEl(b, { type: 'text', x: M, y, w: W, h: this.size.h - M - y, props: { text: '', font: 'Comic Code', size: pt, align: 'justify' } }, { keep: true });
    this.select(body2.id);
    await this.type(body2.id, b.id, lorem(capacity(W, this.size.h - M - y, pt)));
    this.select(null);
    await this.sleep(rand(400, 900));
  }

  addPair(ids, after) {
    if (this.pages().length % 2 || this.pages().length > MAX_PAGES - 2 || this.index(after) % 2 !== 1) return false;
    this.op({ t: 'page.add', id: ids[0], after });
    this.op({ t: 'page.add', id: ids[1], after: ids[0] });
    this.spreads.push(ids);
    return true;
  }

  canChangePair(pair) { return this.ownSpreads().some(([a, b]) => a === pair[0] && b === pair[1]); }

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
    await this.glide(a, this.size.w - 8, 4, rand(300, 600));
    await this.sleep(rand(300, 700));
    if (this.index(a) !== from * 2 || to * 2 + 1 >= this.pages().length || !this.canChangePair([a, b])) return;
    const moves = [[a, to * 2], [b, to * 2 + 1]];
    if (from < to) moves.reverse();
    for (const [id, index] of moves) this.op({ t: 'page.move', id, index: Math.min(index, this.pages().length - 1) });
    this.log('moves its spread', from < to ? 'down' : 'up');
    await this.sleep(400);
  }

  async idle() {
    this.cursor = null;
    this.presence();
    await this.sleep(chance(0.15) ? rand(6000, 14000) : rand(1500, 4000));
  }
}
