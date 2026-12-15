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
//
// Every bot has a personality (writer, designer, lurker) that decides what it likes to do:
// write and retype text with typos, place shapes and dithered pictures, restyle, duplicate, layer,
// drag things across the fold, add spreads and fill them, move its spreads around, follow people.
//
// Bot contributions stay in the zine after the run.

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
if (args.includes('--clean')) {
  console.error('The simulator no longer deletes objects or spreads.');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms / SPEED));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const chance = (p) => Math.random() < p;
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
    super(name, 'bot-', SPEED);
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
        } else if (msg.t === 'reset') {
          console.log('Zine restored; stopping simulation.');
          process.exit(0);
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
    if (!this.alive) return;
    this.send({ t: 'op', op, epoch: this.zine.epoch });
  }
  presence() { this.send({ t: 'presence', p: { name: this.name, color: '#888888', ...this.pres, cursor: this.away ? null : this.cursor, cur: this.cur || null } }); }

  human(p) { return !p.virtual && !isBotName(p.name); }
}

const zid = await zineId();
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
function depart(b) {
  bots.delete(b);
  b.alive = false;
  b.ws.close();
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
    const all = [...bots];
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
      depart(b);
      await sleep(rand(3000, 12000));
      if (leaving) break;
      const n = await arrive();
      if (n) console.log(`${n.name} (${n.kind}) arrives`);
    }
  })();
}

function stop() {
  if (leaving) return;
  leaving = true;
  for (const b of bots) depart(b);
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
if (MINUTES) setTimeout(stop, (MINUTES * 60_000) / 1);
