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

// cut lines in the silver of the selection frame: there, but quieter than the drawing
const PAPER = '#fff', INK = '#000', CUT = '#a9adb2', DIM = '#91939f';
const cutLine = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${CUT}" stroke-width="1.2" stroke-linecap="round"/>`;
const FONT = `font-family="'Comic Code', ui-monospace, monospace"`;

// one A4 side, 88 × 124
function side(x, [l, r]) {
  const W = 88, H = 124, y = 4;
  const num = (cx, cy, n, faded) =>
    `<text x="${cx}" y="${cy}" text-anchor="middle" font-size="${typeof n === 'string' ? 11 : 19}" font-weight="400" fill="${INK}" opacity="${faded ? 0.25 : 1}">${n}</text>`;
  return `
    <rect x="${x}" y="${y}" width="${W}" height="${H}" rx="1.5" fill="${PAPER}"/>
    <line x1="${x + W / 2}" y1="${y}" x2="${x + W / 2}" y2="${y + H}" stroke="${INK}" stroke-opacity="0.3" stroke-dasharray="2 3"/>
    ${num(x + W / 4, y + H / 4 + 7, l)}${num(x + (3 * W) / 4, y + H / 4 + 7, r)}
    ${num(x + W / 4, y + (3 * H) / 4 + 7, l, true)}${num(x + (3 * W) / 4, y + (3 * H) / 4 + 7, r, true)}
    ${cutLine(x, y + H / 2, x + W, y + H / 2)}`;
}

// one A4 side for A7: four A6 quarters, each with the spread turned sideways (front clockwise, back
// counter-clockwise, so the back lines up after flipping on the long edge); the first quarter in full ink
function side7(x, [l, r], back) {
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
    ${cutLine(x, y + qh, x + W, y + qh)}${cutLine(x + qw, y, x + qw, y + H)}`;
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
// bound with two staples on the fold
const staples = (x, y) => `<rect x="${x - 1.5}" y="${y + 14}" width="3" height="11" rx="1" fill="${DIM}"/><rect x="${x - 1.5}" y="${y + 49}" width="3" height="11" rx="1" fill="${DIM}"/>`;
// a folded zine, 52 × 74 at scale 1 (s scales it, x/y is its top-left corner)
const booklet = (x, y, rot = 0, stapled = false, s = 1) => `
  <g transform="translate(${x} ${y}) scale(${s}) rotate(${rot} 26 37)">
    <rect x="0" y="0" width="52" height="74" rx="1" fill="${PAPER}"/>
    <line x1="0" y1="0" x2="0" y2="74" stroke="${INK}" stroke-width="2"/>
    ${stapled ? staples(0, 0) : ''}
  </g>`;

// each drawing cropped to what it shows (x0 to x1, a unit of stroke spare), so the row lines up with the text
// edges; the figure's share of the row is its width, so all four come out at the same scale
// the last step: one stapled zine, and how many of them one print makes
const bound = (count) => `${booklet(36, 30, -4, true, 88 / 74)}
  <text x="116" y="82" font-size="22" font-weight="400" fill="${DIM}">×${count}</text>`;

const step = (svg, title, x0, x1) => `
  <figure style="--w: ${x1 - x0}">
    <svg viewBox="${x0} 3 ${x1 - x0} 128" ${FONT} role="img" aria-label="${title}">${svg}</svg>
  </figure>`;

export function bookletInfo(pageCount, format = 'A6') {
  const n = bookletPages(pageCount);
  // every page carries its place in the booklet, 1 to n: 1 the front cover, n the back cover
  const sheets = imposition(n);
  const k = sheets.length;
  const zines = format === 'A7' ? 4 : 2; // per print
  if (format === 'A7') return `
  <p class="bk-lead">every print makes four zines</p>
  <div class="bk-row">
    ${step(`${side7(20, sheets[0].front, false)}${side7(132, sheets[0].back, true)}`,
      'Print', 19, 221)}
    ${step(`${pile(22, 22, 74, 104, k)}${cutLine(22, 74, 96, 74)}
      ${cutLine(59, 22, 59, 126)}
      ${arrowBetween(96 + fan(k), 144, 74)}${[[144, 18], [188, 18], [144, 79], [188, 79]].map(([x, y], i) => `${pile(x, y, 36, 51, k)}<text x="${x + 4}" y="${y + 10}" font-size="8" fill="${DIM}">${i + 1}</text>`).join('')}`,
      'Cut', 21, 225 + fan(k))}
    ${step(`${pile(2, 34, 120, 85, k)}<line x1="62" y1="26" x2="62" y2="127" stroke="${INK}" stroke-opacity="0.45" stroke-dasharray="2 3"/>
      ${arrowBetween(122 + fan(k), 176, 76.5)}${booklet(176, 34, 0, null, 85 / 74)}`,
      'Fold', 1, 237)}
    ${step(bound(zines), `Bind: ${zines} zines from one print`, 31, 147)}
  </div>`;
  return `
  <p class="bk-lead">every print makes two zines</p>
  <div class="bk-row">
    ${step(`${side(20, sheets[0].front)}${side(132, sheets[0].back)}`,
      'Print', 19, 221)}
    ${step(`${pile(22, 22, 74, 104, k)}${cutLine(22, 74, 96, 74)}
      ${arrowBetween(96 + fan(k), 144, 74)}${pile(144, 16, 74, 52, k)}${pile(144, 80, 74, 52, k)}`,
      'Cut', 21, 219 + fan(k))}
    ${step(`${pile(2, 34, 120, 85, k)}<line x1="62" y1="26" x2="62" y2="127" stroke="${INK}" stroke-opacity="0.45" stroke-dasharray="2 3"/>
      ${arrowBetween(122 + fan(k), 176, 76.5)}${booklet(176, 34, 0, null, 85 / 74)}`,
      'Fold', 1, 237)}
    ${step(bound(zines), `Bind: ${zines} zines from one print`, 31, 147)}
  </div>`;
}
