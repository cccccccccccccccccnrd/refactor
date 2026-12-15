// Plugin loader.
//
// Every folder in plugins/ is a plugin (folders starting with "_" or "." are skipped).
// A plugin may contain:
//   client.js   – ES module loaded in the browser, default export: (zine) => void
//   style.css   – loaded in the browser next to client.js
//   server.js   – ES module loaded in Node,      default export: (api) => void | dispose()
//   plugin.json – optional { "name", "description", "enabled": false }
//
// Plugins are hot reloaded: change a file and the server re-imports server.js and tells
// every browser to reload its plugins.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';

export class PluginHost extends EventEmitter {
  constructor(dir, core) {
    super();
    this.dir = dir;
    this.core = core; // { store, broadcast, apply }
    this.plugins = new Map(); // name -> { name, meta, client, css, server: { dispose, routes, hooks } }
    this.version = Date.now();
  }

  scan() {
    const found = [];
    for (const name of fs.readdirSync(this.dir).sort()) {
      if (name.startsWith('_') || name.startsWith('.')) continue;
      const dir = path.join(this.dir, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      let meta = {};
      try {
        meta = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
      } catch {}
      if (meta.enabled === false) continue;
      found.push({
        name,
        meta,
        client: fs.existsSync(path.join(dir, 'client.js')),
        css: fs.existsSync(path.join(dir, 'style.css')),
        serverFile: fs.existsSync(path.join(dir, 'server.js')) ? path.join(dir, 'server.js') : null,
      });
    }
    return found;
  }

  async unloadAll() {
    for (const p of this.plugins.values()) {
      this.plugins.delete(p.name);
      try { await p.dispose?.(); }
      catch (error) { console.error(`[plugins] ${p.name} dispose failed:`, error); }
    }
  }

  async loadAll() {
    await this.unloadAll();
    for (const info of this.scan()) {
      const p = { ...info, routes: [], hooks: {}, fields: new Map(), dispose: null, error: null };
      this.plugins.set(info.name, p);
      if (info.serverFile) await this.loadServer(p);
    }
    this.version = Date.now();
    const names = [...this.plugins.keys()].join(', ') || '(none)';
    console.log(`[plugins] loaded: ${names}`);
  }

  async loadServer(p) {
    const api = this.makeApi(p);
    try {
      const mod = await import(`${pathToFileURL(p.serverFile).href}?v=${Date.now()}`);
      const ret = await mod.default?.(api);
      if (typeof ret === 'function') p.dispose = ret;
    } catch (e) {
      p.error = e.message;
      console.error(`[plugins] ${p.name}/server.js failed:`, e);
    }
  }

  makeApi(p) {
    const host = this;
    const tag = `[${p.name}]`;
    return {
      name: p.name,
      dir: path.dirname(p.serverFile),
      dataDir: host.core.dataDir,
      createPeer: host.core.createPeer,
      restore: host.core.restore,
      peers: host.core.peers,
      send: host.core.send,
      serveFile: host.core.serveFile,
      presenceField: (key, clean) => p.fields.set(key, clean),
      log: (...a) => console.log(tag, ...a),
      /** All zines: list(), get(id) */
      zines: {
        list: () => host.core.store.list(),
        get: (id) => host.core.store.get(id),
        externalize: (doc) => host.core.store.externalize(doc),
      },
      /** Apply an op as the server (it is broadcast to everyone). */
      apply: (zineId, op) => host.core.apply(zineId, op, { plugin: p.name }),
      /** Send a custom message to every browser on a zine: arrives as zine.on('plugin:<name>', fn) */
      broadcast: (zineId, data) => host.core.broadcast(zineId, { t: 'plugin', plugin: p.name, data }),
      /** Strings are plugin-relative; regexes match an existing absolute URL. */
      route: (method, subpath, handler) => {
        const path = subpath instanceof RegExp ? subpath : `/api/p/${p.name}/${subpath.replace(/^\//, '')}`;
        p.routes.push({ method: method.toUpperCase(), path, handler });
      },
      /**
       * Hooks:
       *   'op'          (zineId, op, meta)            after an op was applied
       *   'reset'       (zineId)                      after restoring a document
       *   'connect' / 'disconnect' (zineId, client)   real editor connections
       *   'presence'    (zineId, client)              name or a registered presence field changed
       *   'message'     (zineId, data, client)        zine.send(name, data); client.reply(data) is private
       *   'beforePrint' (job) => job                  change the print job (e.g. job.lpArgs, job.copies)
       *   'afterPdf'    (job) => job                  job.pdf is a path; you may replace it (imposition, …)
       */
      on: (hook, fn) => {
        (p.hooks[hook] ||= []).push(fn);
      },
    };
  }

  async hook(name, ...args) {
    for (const p of this.plugins.values()) {
      for (const fn of p.hooks[name] || []) {
        try {
          const r = await fn(...args);
          if (r !== undefined && (name === 'beforePrint' || name === 'afterPdf')) args[0] = r;
        } catch (e) {
          console.error(`[plugins] ${p.name} hook ${name} failed:`, e);
        }
      }
    }
    return args[0];
  }

  async hookMessage(zineId, plugin, data, client) {
    const p = this.plugins.get(plugin);
    for (const fn of p?.hooks.message || []) {
      try {
        await fn(zineId, data, client);
      } catch (e) {
        console.error(`[plugins] ${plugin} message hook failed:`, e);
      }
    }
  }

  cleanPresence(raw, out, previous) {
    let changed = false;
    for (const p of this.plugins.values()) {
      for (const [key, clean] of p.fields) {
        if (!Object.hasOwn(raw, key) || Object.hasOwn(out, key)) continue;
        try {
          out[key] = clean(raw[key]);
          if (out[key] !== previous[key]) changed = true;
        } catch (e) { console.error(`[plugins] ${p.name} invalid presence field ${key}:`, e); }
      }
    }
    return changed;
  }

  findRoute(method, pathname) {
    for (const p of this.plugins.values()) {
      for (const r of p.routes) {
        if (r.method !== method) continue;
        if (r.path instanceof RegExp ? r.path.test(pathname) : r.path === pathname) return r;
      }
    }
    return null;
  }

  manifest() {
    return {
      version: this.version,
      plugins: [...this.plugins.values()].map((p) => ({
        name: p.name,
        description: p.meta.description || '',
        client: p.client ? `/plugins/${p.name}/client.js?v=${this.version}` : null,
        css: p.css ? `/plugins/${p.name}/style.css?v=${this.version}` : null,
        error: p.error,
      })),
    };
  }

  async close() {
    this.watcher?.close();
    clearTimeout(this.reloadTimer);
    await this.reloading;
    await this.unloadAll();
  }

  watch() {
    this.reloading = Promise.resolve();
    try {
      this.watcher = fs.watch(this.dir, { recursive: true }, (_ev, file) => {
        if (file && /(^|[/\\])\./.test(file)) return;
        clearTimeout(this.reloadTimer);
        this.reloadTimer = setTimeout(() => {
          this.reloading = this.reloading.then(async () => {
            console.log(`[plugins] change detected (${file}), reloading`);
            await this.loadAll();
            this.emit('reload');
          }).catch(error => console.error('[plugins] reload failed:', error));
        }, 300);
      });
    } catch (e) {
      console.warn('[plugins] watching not supported here, restart to reload plugins:', e.message);
    }
  }
}
