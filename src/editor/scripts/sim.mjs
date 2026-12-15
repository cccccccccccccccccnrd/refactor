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

import { BotActions, freeName, isBotName, MAX_BOTS } from '../plugins/bots/engine.js';
import { createRequire } from 'node:module';
import { applyOp } from '../public/core.js';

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
const BOTS = Math.max(1, Math.min(MAX_BOTS, Number(opt('bots', 3)) || 3));
const MINUTES = Number(opt('minutes', 0)) || 0;
const SPEED = Math.max(0.25, Math.min(8, Number(opt('speed', 1)) || 1));
const STEADY = opt('steady', false) === true;
const VERBOSE = opt('verbose', false) === true;
const CLEAN_ONLY = opt('clean', false) === true;

const BOT_PREFIX = 'bot '; // older runs named bots "bot …"; kept to clean up after them
const BOT_EL = 'bot-'; // ids of what bots make start with this, so they can clean up without touching anyone else's
const PAGE_PREFIX = 'bot-';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms / SPEED));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const chance = (p) => Math.random() < p;
const isBotEl = (el) => el.id.startsWith(BOT_EL) || (typeof el.by === 'string' && el.by.startsWith(BOT_PREFIX));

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

class Bot extends BotActions {
  constructor(name, zid) {
    super(name, BOT_EL, SPEED);
    this.zid = zid;
    this.zine = null;
    this.peers = new Map(); // id -> presence, for following people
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

  human(p) { return !p.virtual && !isBotName(p.name); }
  canRemovePair(pair) {
    return this.canChangePair(pair) && pair.every((id) => this.page(id).elements.every(isBotEl));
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
// cursor themes already on the server: most bots pick one, so different cursors show up
let themes = [];
try { themes = (await fetch(withKey(`${BASE}/api/cursors/installed`)).then((r) => r.json())).map((t) => t.slug); } catch { /* no cursor plugin */ }

async function arrive() {
  const name = freeName(used);
  if (!name) return null;
  used.add(name);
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
for (let i = 0; i < Math.min(BOTS, MAX_BOTS); i++) {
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
