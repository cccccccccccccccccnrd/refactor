// How the zine is printed: A6 pages on a double-sided A4 printer, as a stapled booklet printed twice per
// sheet (one zine to keep, one to give away). imposition() is also what the print renderer uses, so the
// info graphic and the real print always agree. Only numbers go into the markup, so strings are safe.

// pages per booklet: a multiple of 4, blank pages added at the end
export const bookletPages = (pages) => Math.max(4, Math.ceil(pages / 4) * 4);

// The order of the zine's pages in the bound booklet. In the editor the first spread (pages 1 and 2) is the
// cover's outside: page 1 the front cover, page 2 the back cover. Inside follow pages 3, 4, 5 … in order,
// then the blank pages that round the booklet up to a multiple of 4, then the back cover.
// readingOrder(count)[booklet page - 1] = index into zine.pages, or null for a blank page.
export function readingOrder(count) {
  const n = bookletPages(count);
  const inside = Array.from({ length: Math.max(0, count - 2) }, (_, i) => i + 2);
  const order = [0, ...inside];
  while (order.length < n - 1) order.push(null);
  order.push(count > 1 ? 1 : null);
  return order;
}

// page numbers on each A4 sheet, as seen from that side: front [left, right], back [left, right].
// The A5 spread sits twice on each side (top and bottom), the back is printed flipping on the long edge.
export function imposition(n) {
  const sheets = [];
  for (let i = 0; i < n / 4; i++) sheets.push({ front: [n - 2 * i, 2 * i + 1], back: [2 * i + 2, n - 2 * i - 1] });
  return sheets;
}

const PAPER = '#fff', INK = '#000', CUT = '#000', DIM = '#91939f';
const FONT = `font-family="'Comic Code', ui-monospace, monospace"`;

// one A4 side, 88 × 124
function side(x, [l, r], name) {
  const W = 88, H = 124, y = 4;
  const num = (cx, cy, n, faded) =>
    `<text x="${cx}" y="${cy}" text-anchor="middle" font-size="${typeof n === 'string' ? 11 : 19}" font-weight="400" fill="${INK}" opacity="${faded ? 0.25 : 1}">${n}</text>`;
  return `
    <rect x="${x}" y="${y}" width="${W}" height="${H}" rx="1.5" fill="${PAPER}"/>
    <line x1="${x + W / 2}" y1="${y}" x2="${x + W / 2}" y2="${y + H}" stroke="${INK}" stroke-opacity="0.3" stroke-dasharray="2 3"/>
    ${num(x + W / 4, y + H / 4 + 7, l)}${num(x + (3 * W) / 4, y + H / 4 + 7, r)}
    ${num(x + W / 4, y + (3 * H) / 4 + 7, l, true)}${num(x + (3 * W) / 4, y + (3 * H) / 4 + 7, r, true)}
    <line x1="${x}" y1="${y + H / 2}" x2="${x + W}" y2="${y + H / 2}" stroke="${CUT}" stroke-width="1" stroke-dasharray="5 3"/>
    <text x="${x + W / 2}" y="146" text-anchor="middle" font-size="10" fill="${DIM}">${name}</text>`;
}

// one A4 side for A7: four A6 quarters, each with the spread turned sideways (front clockwise, back
// counter-clockwise, so the back lines up after flipping on the long edge); the first quarter in full ink
function side7(x, [l, r], name, back) {
  const W = 88, H = 124, y = 4, qw = W / 2, qh = H / 2;
  const rot = back ? -90 : 90;
  const quarter = (qx, qy, faded) => {
    // turned clockwise the left page lands on top, counter-clockwise at the bottom
    const [top, bottom] = back ? [r, l] : [l, r];
    const num = (cy, n) => `<text x="${qx + qw / 2}" y="${cy}" text-anchor="middle" dominant-baseline="central" font-size="${typeof n === 'string' ? 8 : 13}" font-weight="400" fill="${INK}" opacity="${faded ? 0.25 : 1}" transform="rotate(${rot} ${qx + qw / 2} ${cy})">${n}</text>`;
    return `<line x1="${qx}" y1="${qy + qh / 2}" x2="${qx + qw}" y2="${qy + qh / 2}" stroke="${INK}" stroke-opacity="0.3" stroke-dasharray="2 3"/>${num(qy + qh / 4, top)}${num(qy + (3 * qh) / 4, bottom)}`;
  };
  return `
    <rect x="${x}" y="${y}" width="${W}" height="${H}" rx="1.5" fill="${PAPER}"/>
    ${quarter(x, y, false)}${quarter(x + qw, y, true)}${quarter(x, y + qh, true)}${quarter(x + qw, y + qh, true)}
    <line x1="${x}" y1="${y + qh}" x2="${x + W}" y2="${y + qh}" stroke="${CUT}" stroke-width="1" stroke-dasharray="5 3"/>
    <line x1="${x + qw}" y1="${y}" x2="${x + qw}" y2="${y + H}" stroke="${CUT}" stroke-width="1" stroke-dasharray="5 3"/>
    <text x="${x + W / 2}" y="146" text-anchor="middle" font-size="10" fill="${DIM}">${name}</text>`;
}

const pile = (x, y, w, h, layers) =>
  Array.from({ length: Math.min(layers, 4) }, (_, i) => {
    const o = (Math.min(layers, 4) - 1 - i) * 3;
    return `<rect x="${x + o}" y="${y - o}" width="${w}" height="${h}" rx="1" fill="${PAPER}" stroke="${INK}" stroke-opacity="0.25"/>`;
  }).join('');
const arrow = (x, y) => `<path d="M${x} ${y}h18m-5-4 5 4-5 4" fill="none" stroke="#d2d3dc" stroke-width="1.5"/>`;
// how far a pile's top sheet sits right of its x (the sheets fan out 3 units each)
const fan = (layers) => (Math.min(layers, 4) - 1) * 3;
// an arrow centred in the gap between two drawings (from = right edge of the left one, to = left edge of the right one)
const arrowBetween = (from, to, y) => arrow((from + to) / 2 - 9, y);
// bound with two staples on the fold, or with rings through holes along it
const staples = (x, y) => `<rect x="${x - 1.5}" y="${y + 14}" width="3" height="11" rx="1" fill="${DIM}"/><rect x="${x - 1.5}" y="${y + 49}" width="3" height="11" rx="1" fill="${DIM}"/>`;
const rings = (x, y) => [10, 23, 37, 51, 64].map((d) => `<circle cx="${x + 4.5}" cy="${y + d}" r="1.6" fill="#0a0a0c"/><path d="M${x + 4.5} ${y + d - 3.2}a4.6 3.2 0 1 0 0 6.4" fill="none" stroke="${DIM}" stroke-width="1.8" stroke-linecap="round"/>`).join('');
// a folded zine, 52 × 74 at scale 1 (s scales it, x/y is its top-left corner)
const booklet = (x, y, rot = 0, bind = null, s = 1) => `
  <g transform="translate(${x} ${y}) scale(${s}) rotate(${rot} 26 37)">
    <rect x="0" y="0" width="52" height="74" rx="1" fill="${PAPER}"/>
    <line x1="0" y1="0" x2="0" y2="74" stroke="${INK}" stroke-width="2"/>
    ${bind === 'staple' ? staples(0, 0) : bind === 'rings' ? rings(0, 0) : ''}
    <text x="26" y="44" text-anchor="middle" font-size="20" font-weight="400" fill="${INK}">1</text>
  </g>`;

const step = (svg, title, text) => `
  <figure>
    <svg viewBox="0 0 240 150" ${FONT} role="img" aria-label="${title}">${svg}</svg>
    <figcaption><b>${title}</b>${text}</figcaption>
  </figure>`;

export function bookletInfo(pageCount, format = 'A7') {
  const n = bookletPages(pageCount);
  // the drawing shows the zine's own page numbers (as in the editor), blank where a page is left empty
  const order = readingOrder(pageCount);
  // the cover has no number (front, back), the inside counts from 1 (see pageNumber in core.js)
  const zineNo = (b) => (order[b - 1] == null ? '' : order[b - 1] === 0 ? 'front' : order[b - 1] === 1 ? 'back' : order[b - 1] - 1);
  const sheets = imposition(n).map((sh) => ({ front: sh.front.map(zineNo), back: sh.back.map(zineNo) }));
  const k = sheets.length;
  const blank = n - pageCount;
  if (format === 'A7') return `
  <p class="bk-lead">every print makes four zines: one to keep, three to give away.</p>
  <div class="bk-row">
    ${step(`${side7(20, sheets[0].front, 'front', false)}${side7(132, sheets[0].back, 'back', true)}`,
      'Print', 'Both sides, long-edge flip.')}
    ${step(`${pile(22, 22, 74, 104, k)}<line x1="22" y1="74" x2="96" y2="74" stroke="${CUT}" stroke-width="1" stroke-dasharray="5 3"/>
      <line x1="59" y1="22" x2="59" y2="126" stroke="${CUT}" stroke-width="1" stroke-dasharray="5 3"/>
      ${arrowBetween(96 + fan(k), 144, 74)}${[[144, 18], [188, 18], [144, 79], [188, 79]].map(([x, y], i) => `${pile(x, y, 36, 51, k)}<text x="${x + 4}" y="${y + 10}" font-size="8" fill="${DIM}">${i + 1}</text>`).join('')}`,
      'Cut', 'Across the middle first, then each half down the middle on its own. Don’t stack the halves, or the zines get mixed. The small 1–4 in the corners keeps the piles apart.')}
    ${step(`${pile(2, 34, 120, 85, k)}<line x1="62" y1="26" x2="62" y2="127" stroke="${INK}" stroke-opacity="0.45" stroke-dasharray="2 3"/>
      ${arrowBetween(122 + fan(k), 176, 76.5)}${booklet(176, 34, 0, null, 85 / 74)}`,
      'Fold', 'Each quarter sideways, in the middle, page 1 outside.')}
    ${step(`${booklet(36, 30, -4, 'staple', 88 / 74)}${booklet(142, 30, 4, 'rings', 88 / 74)}`,
      'Bind', 'Two staples on the fold, or punch and add rings.')}
  </div>`;
  return `
  <p class="bk-lead">Every print makes two zines: one to keep, one to give away.</p>
  <div class="bk-row">
    ${step(`${side(20, sheets[0].front, 'front')}${side(132, sheets[0].back, 'back')}`,
      'Print', 'Both sides, long-edge flip.')}
    ${step(`${pile(22, 22, 74, 104, k)}<line x1="22" y1="74" x2="96" y2="74" stroke="${CUT}" stroke-width="1" stroke-dasharray="5 3"/>
      ${arrowBetween(96 + fan(k), 144, 74)}${pile(144, 16, 74, 52, k)}${pile(144, 80, 74, 52, k)}`,
      'Cut', 'Across the middle, on the dashed line.')}
    ${step(`${pile(2, 34, 120, 85, k)}<line x1="62" y1="26" x2="62" y2="127" stroke="${INK}" stroke-opacity="0.45" stroke-dasharray="2 3"/>
      ${arrowBetween(122 + fan(k), 176, 76.5)}${booklet(176, 34, 0, null, 85 / 74)}`,
      'Fold', 'Each half in the middle, page 1 outside.')}
    ${step(`${booklet(36, 30, -4, 'staple', 88 / 74)}${booklet(142, 30, 4, 'rings', 88 / 74)}`,
      'Bind', 'Two staples on the fold, or punch and add rings.')}
  </div>`;
}
