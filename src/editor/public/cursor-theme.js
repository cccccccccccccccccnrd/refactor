// Cursor themes (sets from the rw-designer.com library, converted by the server; see server/cursors.js).
// Your own theme replaces the --cur-* variables the stylesheet uses; other people's themes are fetched
// the same way to draw their arrows on the pages.

const themes = new Map(); // slug -> manifest | null (once loaded)
const loading = new Map(); // slug -> promise

/** The theme's manifest, or null; undefined while it's still loading (calls onLoad when it arrives). */
export function themeNow(slug, onLoad) {
  if (!slug) return null;
  if (themes.has(slug)) return themes.get(slug);
  loadTheme(slug).then(() => onLoad?.());
  return undefined;
}

export function loadTheme(slug) {
  if (!slug) return Promise.resolve(null);
  if (themes.has(slug)) return Promise.resolve(themes.get(slug));
  if (!loading.has(slug)) {
    loading.set(slug, fetch(`/api/cursors/set/${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((t) => {
        themes.set(slug, t);
        loading.delete(slug);
        return t;
      }));
  }
  return loading.get(slug);
}

// what each of our cursors falls back to while a theme lacks it
const FALLBACK = { grab: 'pointer', grabbing: 'pointer', copy: 'default', wait: 'progress', progress: 'default' };
const KEYWORD = { default: 'default', pointer: 'pointer', text: 'text', move: 'move', 'ew-resize': 'ew-resize', 'ns-resize': 'ns-resize', 'nwse-resize': 'nwse-resize', 'nesw-resize': 'nesw-resize', 'not-allowed': 'not-allowed', crosshair: 'crosshair', grab: 'grab', grabbing: 'grabbing', copy: 'copy', wait: 'wait', progress: 'progress' };

/** Use a theme for this page's own cursors (null: the built-in WinClassic Silver). */
export async function applyCursorTheme(slug) {
  let style = document.getElementById('cursor-theme');
  if (!style) document.head.append((style = Object.assign(document.createElement('style'), { id: 'cursor-theme' })));
  const t = await loadTheme(slug);
  if (!t) return (style.textContent = '');
  const decl = [];
  for (const name of Object.keys(KEYWORD)) {
    const r = t.roles[name] || t.roles[FALLBACK[name]] || t.roles[FALLBACK[FALLBACK[name]]];
    if (r) decl.push(`--cur-${name}: url(${r.url}) ${r.x} ${r.y}, ${KEYWORD[name]};`);
  }
  style.textContent = `:root { ${decl.join(' ')} }`;
}
