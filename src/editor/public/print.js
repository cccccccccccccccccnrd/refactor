// Renders a zine (or some pages of it) for printing. Used by headless Chromium on the server,
// and as a preview in any browser: /render.html?zine=<id>&pages=<id,id>
import { createRegistry, baseApi, loadPlugins, renderPage, h, setFormat, placeColophon, contributors, placeContributors, placeFolio } from './core.js';
import { bookletPages, imposition, readingOrder } from './booklet-info.js';

const q = new URLSearchParams(location.search);
const reg = createRegistry();
const api = baseApi(reg, 'print');
window.zine = api;

const zine = await fetch(`/api/zines/${encodeURIComponent(q.get('zine'))}`).then((r) => r.json());
const A7 = (zine.format || 'A7') === 'A7';
setFormat(zine.format);
// the PDF page: an A4 sheet in the booklet layout (Chrome's PDF takes the default @page, not the sheets' named
// one, so A4 has to be the default there), otherwise one zine page per PDF page at the zine's page size
document.head.append(h('style', `@page { size: ${q.get('layout') === 'booklet' ? '210mm 297mm' : A7 ? '74mm 105mm' : '105mm 148mm'}; margin: 0; }`));
await loadPlugins(api);

const only = q.get('pages')?.split(',').filter(Boolean);
const pages = only?.length ? zine.pages.filter((p) => only.includes(p.id)) : zine.pages;
document.title = 'refactor';
if (q.has('mag')) document.documentElement.classList.add('mag'); // pictures for magazine mode: pages only, no frame

// the colophon: the print's own unix time and number come from the server (?t=&no=); a preview shows the next print's
const status = await fetch('/api/status').then((r) => r.json()).catch(() => ({}));
const colophon = { t: Number(q.get('t')) || Math.floor(Date.now() / 1000), no: Number(q.get('no')) || status.nextPrint, build: status.build };
const names = contributors(zine);
const pageNode = (page) => {
  const node = h('div.page');
  if (page) renderPage(node, page, reg, { mode: 'print', api });
  if (page && page.id === zine.pages[1]?.id) placeColophon(node, colophon);
  if (page && page.id === zine.pages[1]?.id) placeContributors(node, names);
  if (page) placeFolio(node, zine.pages.indexOf(page), zine.pages.length);
  return node;
};

// cut marks: short hairlines on the cut lines at the sheet's edges, just inside what the printer can reach
// (the outer ~4.2 mm stays blank) and within the pages' white border, so they never touch the artwork.
// A7: a cross cut (vertical and horizontal through the middle); A6: one cut across.
function cutMarks(cross) {
  const m = ['l', 'r'].map((s) => h(`i.cut.h.${s}`));
  if (cross) m.push(...['t', 'b'].map((s) => h(`i.cut.v.${s}`)));
  return h('div.cuts', ...m);
}

if (q.get('layout') === 'booklet') {
  // A4, double-sided: each side carries the same A5 spread twice (top and bottom), so one cut across
  // the middle of the stack gives two identical piles, each folded and stapled into an A6 zine
  document.documentElement.classList.add('booklet');
  const n = bookletPages(pages.length);
  // booklet page b holds zine page order[b - 1]: page 1 the front cover, page 2 the back cover (see readingOrder)
  const order = readingOrder(pages.length);
  const at = (b) => (order[b - 1] == null ? null : pages[order[b - 1]]);
  if (A7) {
    // A7: each A4 side has four A6 quarters with the A6 spread turned sideways in each (clockwise on the
    // front, counter-clockwise on the back), so a cross cut gives four piles, each folded into an A7 zine
    for (const sheet of imposition(n)) {
      for (const [pair, back] of [[sheet.front, false], [sheet.back, true]]) {
        const side = h('div.sheet.a7');
        for (let copy = 0; copy < 4; copy++) {
          // its position, 1–4, small beside the cut mark at the sheet's edge: after the cross cut the four piles stay
          // apart even if the halves got stacked. Long-edge flip: on the back left and right swap places.
          const no = back ? [2, 1, 4, 3][copy] : copy + 1;
          side.append(h('div.quad', h(`div.sp${back ? '.back' : ''}`, ...pair.map((num) => pageNode(at(num)))),
            h(`i.pos.${copy < 2 ? 't' : 'b'}.${copy % 2 ? 'r' : 'l'}`, String(no))));
        }
        side.append(cutMarks(true));
        document.body.append(side);
      }
    }
  }
  for (const sheet of A7 ? [] : imposition(n)) {
    for (const pair of [sheet.front, sheet.back]) {
      const side = h('div.sheet');
      for (let copy = 0; copy < 2; copy++) for (const num of pair) side.append(pageNode(at(num)));
      side.append(cutMarks(false));
      document.body.append(side);
    }
  }
} else {
  // one A6 page per PDF page; grouped in spreads only for the on-screen preview
  for (let i = 0; i < pages.length; i += 2) {
    const spread = h('div.spread');
    document.body.append(spread);
    for (const page of pages.slice(i, i + 2)) spread.append(pageNode(page));
  }
}

// wait for images and fonts so the PDF is complete
await document.fonts.ready;
// wait without taking over img.onload: the image plugin draws its dithered pictures in it, and an image still
// loading here would otherwise never be drawn (blank in the PDF)
await Promise.all([...document.images].map((img) => (img.complete ? null : new Promise((r) => {
  img.addEventListener('load', r, { once: true });
  img.addEventListener('error', r, { once: true });
}))));
document.documentElement.dataset.ready = '1';
if (q.has('print')) print();
