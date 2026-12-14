// Sign in with the 40C3 Hub (events.ccc.de), over OpenID Connect: authorization code flow with PKCE.
// On when HUB_CLIENT_ID is set. An assembly creates the OIDC client in the Hub backoffice; register the
// redirect URI there exactly as this server builds it (HUB_REDIRECT_URI, or <how you open it>/auth/callback).
//
//   HUB_CLIENT_ID=...         the client's ID
//   HUB_CLIENT_SECRET=...     only for confidential clients (public clients use PKCE alone)
//   HUB_REDIRECT_URI=...      e.g. http://refactor.local:8040/auth/callback (default: from the request's Host)
//   HUB_DISCOVERY=...         default: the 40C3 Hub's openid-configuration
//
// We only want to know who someone is: after the login the server asks the Hub's userinfo endpoint (over
// TLS, with the fresh access token) for the username, keeps a session of its own and forgets the tokens.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DISCOVERY = 'https://events.ccc.de/congress/2026/hub/.well-known/openid-configuration';
const COOKIE = 'refactor_session';
const SESSION_DAYS = 14;

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const cookie = (req, name) => new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie || '')?.[1];
const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/');

export class HubAuth {
  constructor(dataDir, env = process.env) {
    this.clientId = env.HUB_CLIENT_ID || '';
    this.clientSecret = env.HUB_CLIENT_SECRET || '';
    this.redirectUri = env.HUB_REDIRECT_URI || '';
    this.discoveryUrl = env.HUB_DISCOVERY || DISCOVERY;
    this.file = path.join(dataDir, 'sessions.json');
    this.pending = new Map(); // state -> { verifier, next, redirectUri, at }
    this.sessions = new Map(); // token -> { user: { username, name }, exp }
    this.config = null;
    if (this.enabled) {
      try {
        for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(this.file, 'utf8')))) if (v.exp > Date.now()) this.sessions.set(k, v);
      } catch { /* no sessions yet */ }
    }
  }

  get enabled() { return !!this.clientId; }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.sessions)));
      fs.renameSync(tmp, this.file);
    }, 200);
  }

  async discover() {
    if (!this.config) {
      const res = await fetch(this.discoveryUrl, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`Hub discovery → ${res.status}`);
      this.config = await res.json();
    }
    return this.config;
  }

  /** The signed-in Hub user for this request, or null. */
  userFor(req) {
    const token = cookie(req, COOKIE);
    const s = token && this.sessions.get(token);
    if (!s) return null;
    if (s.exp < Date.now()) {
      this.sessions.delete(token);
      this.save();
      return null;
    }
    return s.user;
  }

  redirectFor(req) {
    if (this.redirectUri) return this.redirectUri;
    const proto = String(req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')).split(',')[0];
    return `${proto}://${req.headers.host}/auth/callback`;
  }

  /** GET /auth/login?next=/… → off to the Hub. */
  async login(req, res, url) {
    const cfg = await this.discover();
    const state = b64url(crypto.randomBytes(18));
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const redirectUri = this.redirectFor(req);
    const now = Date.now();
    for (const [k, v] of this.pending) if (now - v.at > 10 * 60_000) this.pending.delete(k);
    this.pending.set(state, { verifier, next: safeNext(url.searchParams.get('next')), redirectUri, at: now });
    const q = new URLSearchParams({
      response_type: 'code', client_id: this.clientId, redirect_uri: redirectUri, scope: 'openid profile',
      state, code_challenge: challenge, code_challenge_method: 'S256',
    });
    res.writeHead(302, { location: `${cfg.authorization_endpoint}?${q}`, 'cache-control': 'no-store' });
    res.end();
  }

  /** GET /auth/callback?code&state → a session, then back where they came from. */
  async callback(req, res, url) {
    const p = this.pending.get(url.searchParams.get('state') || '');
    if (!p) throw Object.assign(new Error('That sign-in link has expired. Try again.'), { status: 400 });
    this.pending.delete(url.searchParams.get('state'));
    if (url.searchParams.get('error')) throw Object.assign(new Error(`The Hub said: ${url.searchParams.get('error_description') || url.searchParams.get('error')}`), { status: 400 });
    const cfg = await this.discover();
    const form = new URLSearchParams({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: p.redirectUri, code_verifier: p.verifier, client_id: this.clientId });
    const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    if (this.clientSecret) headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(this.clientId)}:${encodeURIComponent(this.clientSecret)}`).toString('base64')}`;
    const tr = await fetch(cfg.token_endpoint, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(15000) });
    const tok = await tr.json().catch(() => ({}));
    if (!tr.ok || !tok.access_token) throw Object.assign(new Error(`The Hub didn't accept the sign-in (${tok.error_description || tok.error || tr.status}).`), { status: 502 });
    const ur = await fetch(cfg.userinfo_endpoint, { headers: { authorization: `Bearer ${tok.access_token}`, accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const info = await ur.json().catch(() => ({}));
    const username = String(info.preferred_username || info.name || '').trim().slice(0, 40);
    if (!ur.ok || !username) throw Object.assign(new Error('The Hub did not tell us your username.'), { status: 502 });
    const session = b64url(crypto.randomBytes(32));
    this.sessions.set(session, { user: { username, name: String(info.name || username).slice(0, 60) }, exp: Date.now() + SESSION_DAYS * 86400_000 });
    this.save();
    console.log(`[auth] ${username} signed in`);
    res.writeHead(302, {
      location: p.next,
      'set-cookie': `${COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`,
      'cache-control': 'no-store',
    });
    res.end();
  }

  logout(req, res) {
    const token = cookie(req, COOKIE);
    if (token && this.sessions.delete(token)) this.save();
    res.writeHead(302, { location: '/', 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
    res.end();
  }
}

/** The page someone who isn't signed in gets. */
export const loginPage = (next) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>refactor</title><link rel="icon" href="/favicon.svg?v=3" type="image/svg+xml"><link rel="stylesheet" href="/style.css">
<style>
  body { display: grid; place-items: center; min-height: 100vh; overflow: auto; }
  .login { display: flex; flex-direction: column; align-items: center; gap: 18px; padding: 28px 30px; border-radius: 16px; border: 1px solid var(--glass-edge); background: #0a0a0c; text-align: center; max-width: 340px; }
  .login h1 { margin: 0; font: normal 28px/1 Sharp, monospace; color: #fff; }
  .login p { margin: 0; color: var(--ink-2); line-height: 1.5; }
  .login button { padding: 6px 18px; }
</style></head>
<body><main class="login">
  <h1>refactor</h1>
  <p>Make the zine together. Sign in with your 40C3 Hub account so everyone sees who is who.</p>
  <form action="/auth/login" method="get"><input type="hidden" name="next" value="${safeNext(next).replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}"><button class="accent">Sign in with the Hub</button></form>
</main></body></html>`;
