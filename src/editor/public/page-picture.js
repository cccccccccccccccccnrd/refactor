// A live page as a picture: the editor's own page (what everyone sees, as it changes) drawn into a canvas,
// for magazine mode's paper (public/mag.js). The page is cloned into an SVG <foreignObject> with everything it
// needs inlined (the page and plugin styles, the fonts it uses, its images, its canvases), so the browser can
// draw it like any image. Same-origin data only, so the canvas stays usable as a WebGL texture.

const PX_PER_MM = 96 / 25.4;
const dataUrls = new Map(); // url -> Promise<data: url>
let styles = null;
// a canvas as a picture, kept while it stays the same (the image plugin marks what it drew: dataset.sig)
const canvasUrls = new WeakMap();
function canvasUrl(c, maxW) {
  const w = Math.max(1, Math.min(c.width, Math.round(maxW) || c.width));
  const key = `${c.dataset.sig}|${w}`;
  const kept = canvasUrls.get(c);
  if (c.dataset.sig && kept?.key === key) return kept.url;
  let url;
  if (w < c.width) { // smaller: averaged down, as small print looks from afar
    const t = document.createElement('canvas');
    t.width = w;
    t.height = Math.max(1, Math.round((c.height * w) / c.width));
    const g = t.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, t.width, t.height);
    url = t.toDataURL();
  } else url = c.toDataURL();
  if (c.dataset.sig) canvasUrls.set(c, { key, url });
  return url;
}
// an <img> as a data: url at most `size` px on its longer side (kept per url and size)
const smalls = new Map();
function smallPicture(img, url, size) {
  size = Math.max(16, Math.round(size / 64) * 64); // in steps, so small changes reuse it
  const key = `${url}|${size}`;
  if (!smalls.has(key)) {
    smalls.set(key, (async () => {
      if (!img?.naturalWidth || Math.max(img.naturalWidth, img.naturalHeight) <= size) return dataUrl(url);
      const k = size / Math.max(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, c.width, c.height);
      return /\.png($|\?)/i.test(url) ? c.toDataURL() : c.toDataURL('image/jpeg', 0.9);
    })());
  }
  return smalls.get(key);
}
// a font face with its file inline, made once
const faces = new Map();
const faceInline = (f) => {
  if (!faces.has(f.css)) faces.set(f.css, inlineUrls(f.css, f.href));
  return faces.get(f.css);
}; // Promise<{ base: css, fonts: [{ family, css }] }>

function dataUrl(url) {
  if (!dataUrls.has(url)) {
    dataUrls.set(url, fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`${r.status} ${url}`))))
      .then((b) => new Promise((ok, fail) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = fail; fr.readAsDataURL(b); })));
  }
  return dataUrls.get(url);
}

// every url(...) in a stylesheet, fetched and put inline
async function inlineUrls(css, base) {
  const found = [...css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)];
  for (const [all, , u] of found) {
    if (u.startsWith('data:')) continue;
    try { css = css.split(all).join(`url("${await dataUrl(new URL(u, base).href)}")`); } catch { /* left as it was */ }
  }
  return css;
}

/** The styles a page needs: page.css and the plugins' styles; @font-face rules kept apart, to add only those a page uses. */
function pageStyles() {
  styles ||= (async () => {
    const hrefs = [...document.querySelectorAll('link[rel=stylesheet]')].map((l) => l.href).filter((h) => /\/page\.css|\/plugins\//.test(h));
    let base = '';
    const fonts = [];
    for (const href of hrefs) {
      const css = await fetch(href).then((r) => r.text()).catch(() => '');
      const faces = css.match(/@font-face\s*{[^}]*}/g) || [];
      for (const f of faces) {
        const family = /font-family:\s*(['"]?)([^;'"]+)\1/.exec(f)?.[2];
        if (!family) continue;
        const weight = +(/font-weight:\s*(\d+)/.exec(f)?.[1] || 400) >= 600 ? 700 : 400;
        const style = /font-style:\s*italic/.test(f) ? 'italic' : 'normal';
        fonts.push({ family, key: `${family}|${weight}|${style}`, css: f, href });
      }
      base += (await inlineUrls(css.replace(/@font-face\s*{[^}]*}/g, ''), href)) + '\n';
    }
    return { base, fonts };
  })();
  return styles;
}

/** Fetches and prepares the styles and fonts ahead (the first drawing would wait for them otherwise). */
export async function warmPagePicture() {
  const { fonts } = await pageStyles();
  for (const f of fonts) await faceInline(f);
}

/**
 * Draws a page node (the editor's .page) into a new canvas, `px` canvas pixels per mm.
 * Rejects if the browser won't draw it (then keep the server's picture).
 */
export async function pagePicture(page, { w, h, px }) {
  const { base, fonts } = await pageStyles();
  const clone = page.cloneNode(true);
  // what the editor shows but the print doesn't
  clone.querySelectorAll('.text-overflow').forEach((n) => n.classList.remove('text-overflow'));
  clone.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
  // hidden originals (behind a dithered image) aren't drawn: left out, they'd only weigh the picture down
  const orig = page.querySelectorAll('img');
  clone.querySelectorAll('img').forEach((img, i) => { if (orig[i] && getComputedStyle(orig[i]).display === 'none') img.remove(); });
  // canvases (dithered images) as pictures, no sharper than the magazine shows them
  const canvases = page.querySelectorAll('canvas');
  clone.querySelectorAll('canvas').forEach((c, i) => {
    const img = document.createElement('img');
    for (const a of c.attributes) img.setAttribute(a.name, a.value);
    try { img.src = canvasUrl(canvases[i], (canvases[i].offsetWidth / PX_PER_MM) * px); } catch { /* an empty spot */ }
    c.replaceWith(img);
  });
  // pictures inline, no sharper than the magazine shows them (an upload can be megabytes)
  const shown = [...page.querySelectorAll('img')].filter((i) => getComputedStyle(i).display !== 'none');
  await Promise.all([...clone.querySelectorAll('img')].map(async (img, i) => {
    const src = img.getAttribute('src');
    if (!src || src.startsWith('data:')) return;
    const o = shown[i];
    img.setAttribute('src', await smallPicture(o, new URL(src, location.href).href, Math.max(o?.offsetWidth || 0, o?.offsetHeight || 0) / PX_PER_MM * px).catch(() => ''));
  }));
  // only the fonts this page uses: each family, weight and style its text is set in (a face is ~100 KB)
  const want = new Set();
  for (const n of page.querySelectorAll('*')) {
    if (![...n.childNodes].some((t) => t.nodeType === 3 && t.data.trim())) continue;
    const cs = getComputedStyle(n);
    const family = cs.fontFamily.split(',')[0].trim().replace(/^['"]|['"]$/g, '');
    const key = `${family}|${+cs.fontWeight >= 600 ? 700 : 400}|${cs.fontStyle === 'normal' ? 'normal' : 'italic'}`;
    // Let the browser synthesize missing styles from the same faces as the editor.
    want.add(fonts.some(f => f.key === key) ? key : family);
  }
  let faceCss = '';
  for (const f of fonts) {
    if (want.has(f.key) || want.has(f.family)) faceCss += await faceInline(f);
  }
  // the page's size and margin, as the editor has them
  const root = getComputedStyle(document.documentElement);
  const vars = ['--page-w', '--page-h', '--page-margin'].map((v) => `${v}:${root.getPropertyValue(v)}`).join(';');
  clone.style.position = 'relative';
  clone.style.width = `${w}mm`;
  clone.style.height = `${h}mm`;
  const wPx = w * PX_PER_MM, hPx = h * PX_PER_MM;
  const xhtml = new XMLSerializer().serializeToString(clone);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * px)}" height="${Math.round(h * px)}" viewBox="0 0 ${wPx} ${hPx}">`
    + `<foreignObject x="0" y="0" width="${wPx}" height="${hPx}"><div xmlns="http://www.w3.org/1999/xhtml" style="${vars};margin:0;width:${wPx}px;height:${hPx}px;overflow:hidden;background:#fff">`
    + `<style><![CDATA[${(faceCss + base).replaceAll(']]>', ']] >')}]]></style>${xhtml}</div></foreignObject></svg>`;
  const img = new Image();
  img.decoding = 'sync';
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  // Check WebGL eligibility on one pixel without synchronously reading back the full page texture.
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const check = probe.getContext('2d', { willReadFrequently: true });
  check.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1);
  check.getImageData(0, 0, 1, 1);
  const c = document.createElement('canvas');
  c.width = Math.round(w * px);
  c.height = Math.round(h * px);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}
