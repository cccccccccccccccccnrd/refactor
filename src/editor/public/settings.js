// Personal settings: kept in this browser only (localStorage), changed on /panel, applied live in every
// open editor tab (through the storage event).

export const SETTINGS = [
  { key: 'cursors', label: "Other users' cursors and name tags", type: 'toggle', def: true, kbd: 'y' },
  { key: 'snap', label: 'Snap to edges, centres and margins', type: 'toggle', def: true, hint: 'hold Alt while dragging to skip it once', kbd: 's' },
  { key: 'margins', label: 'Margin guide', type: 'toggle', def: true, kbd: 'w' },
  { key: 'nudge', label: 'Arrow keys move (mm)', type: 'choice', def: 1, options: [[0.5, '0.5'], [1, '1'], [2, '2'], [5, '5']] },
];

const KEY = 'refactor:settings';
const defaults = Object.fromEntries(SETTINGS.map((s) => [s.key, s.def]));

export function loadSettings() {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...defaults };
  }
}

export function saveSetting(key, value) {
  const s = loadSettings();
  s[key] = value;
  localStorage.setItem(KEY, JSON.stringify(s));
  dispatchEvent(new CustomEvent('refactor:settings', { detail: KEY }));
  return s;
}

export function saveName(name) {
  localStorage.setItem('name', name);
  dispatchEvent(new CustomEvent('refactor:settings', { detail: 'name' }));
}

/** Calls back when the settings or the name change, in this tab or another one. */
export function onSettingsChange(cb) {
  addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === 'name') cb(loadSettings(), e.key);
  });
  addEventListener('refactor:settings', (e) => cb(loadSettings(), e.detail));
}
