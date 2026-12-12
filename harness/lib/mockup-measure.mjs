// Measures the mockups of a Mendix app: size, ground colour, palette, accent, and the rectangles of each page from the outside in
// (bands, rails, panels, tiles), with repeated tiles counted. They are facts for the component specification (docs/design/COMPONENTS.md):
// "4 tiles of 255 x 80 px", not "a few cards". Text and icons are not read; the designer looks at the image for what the rectangles hold.
//
// How: the page is reduced to at most 360 px width and its colours are grouped (4 bits per channel; only groups that hold at least 0.15 %
// of the pixels count). For every group, the connected areas of that colour are found (text on a panel is bridged: gaps
// of a few pixels are closed). An area that is mostly filled is one rectangle (what sits on it leaves holes); an L-shaped area (a header
// band touching a side rail of the same colour) is cut into rectangles by scanline. A rectangle inside another one is its child.
// Positions and sizes are given in the pixels of the original image.
import fs from 'node:fs';
import path from 'node:path';
import { loadImage, analyze } from './look.mjs';
import { resize } from './png.mjs';
import { REFERENCE_DIRS } from './design-compare.mjs';

export const MEASURED_FILE = 'docs/design/MEASURED.md';
export const MEASURED_JSON = 'docs/design/measured.json';
const WORK_WIDTH = 360, MIN_SHARE = 0.0015, SOLID = 0.85, MIN_W = 8, MIN_H = 5, MIN_AREA = 40, TEXT_DENSITY = 0.5, MAX_ROWS = 150;
const hex = (rgb) => '#' + rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');

/** Colour groups of the picture: { ids (group per pixel, -1 for rare colours), colours (mean rgb per group), ground (group index) }. */
function colourGroups(img) {
  const { width: w, height: h, data } = img; const n = w * h; const bins = new Uint16Array(n); const count = new Float64Array(4096); const sum = new Float64Array(4096 * 3);
  for (let i = 0; i < n; i++) { const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2]; const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4); bins[i] = bin; count[bin]++; sum[bin * 3] += r; sum[bin * 3 + 1] += g; sum[bin * 3 + 2] += b; }
  const order = [...count.keys()].filter(k => count[k] >= n * MIN_SHARE).sort((a, b) => count[b] - count[a]);
  const groupOf = new Int16Array(4096).fill(-1); order.forEach((bin, g) => { groupOf[bin] = g; });
  const ids = new Int16Array(n); for (let i = 0; i < n; i++) ids[i] = groupOf[bins[i]];
  return { ids, colours: order.map(bin => [sum[bin * 3] / count[bin], sum[bin * 3 + 1] / count[bin], sum[bin * 3 + 2] / count[bin]]), shares: order.map(bin => count[bin] / n), ground: 0 };
}

/** The connected areas of one colour group: [{ x, y, w, h, count, labels (Int32Array), label }]; gaps of up to 4 px (rows) and 2 px (columns) are bridged. */
function areas(ids, w, h, group) {
  const mask = new Uint8Array(w * h); let on = 0; for (let i = 0; i < w * h; i++) if (ids[i] === group) { mask[i] = 1; on++; }
  if (on < MIN_AREA) return { list: [], labels: null };
  const bridge = (gap, vertical) => {
    const outer = vertical ? w : h, inner = vertical ? h : w;
    for (let a = 0; a < outer; a++) { let last = -1; for (let b = 0; b < inner; b++) { const i = vertical ? b * w + a : a * w + b; if (mask[i]) { if (last >= 0 && b - last > 1 && b - last <= gap + 1) for (let t = last + 1; t < b; t++) mask[vertical ? t * w + a : a * w + t] = 1; last = b; } } }
  };
  bridge(4, false); bridge(2, true);
  const labels = new Int32Array(w * h); const list = []; let next = 0;
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || labels[s]) continue;
    const id = ++next; let minX = w, minY = h, maxX = 0, maxY = 0, count = 0; const stack = [s]; labels[s] = id;
    const rowMin = new Int32Array(h).fill(w), rowMax = new Int32Array(h).fill(-1);
    while (stack.length) {
      const i = stack.pop(); const x = i % w, y = (i / w) | 0; count++;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x < rowMin[y]) rowMin[y] = x; if (x > rowMax[y]) rowMax[y] = x;
      if (x > 0 && mask[i - 1] && !labels[i - 1]) { labels[i - 1] = id; stack.push(i - 1); }
      if (x < w - 1 && mask[i + 1] && !labels[i + 1]) { labels[i + 1] = id; stack.push(i + 1); }
      if (y > 0 && mask[i - w] && !labels[i - w]) { labels[i - w] = id; stack.push(i - w); }
      if (y < h - 1 && mask[i + w] && !labels[i + w]) { labels[i + w] = id; stack.push(i + w); }
    }
    // hull: how much of the box the rows of the area span from its left to its right edge. A card with tiles on it has holes but spans
    // its full width on every row (hull = box); an L-shape (header band + side rail) does not.
    let hull = 0; for (let y = minY; y <= maxY; y++) if (rowMax[y] >= 0) hull += rowMax[y] - rowMin[y] + 1;
    list.push({ x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, count, hull, label: id });
  }
  return { list, labels };
}

/** Cuts an area that is not a filled rectangle into rectangles: rows of equal extent are merged downwards. */
function decompose(area, labels, w) {
  const rects = []; let open = [];
  for (let y = area.y; y < area.y + area.h; y++) {
    const runs = []; let x = area.x;
    while (x < area.x + area.w) { if (labels[y * w + x] === area.label) { const x0 = x; while (x < area.x + area.w && labels[y * w + x] === area.label) x++; runs.push([x0, x - 1]); } else x++; }
    const still = [];
    for (const [x0, x1] of runs) {
      const hit = open.find(r => !r.used && Math.abs(r.x0 - x0) <= 1 && Math.abs(r.x1 - x1) <= 1 && r.y1 === y - 1);
      if (hit) { hit.y1 = y; hit.used = true; still.push(hit); } else still.push({ x0, x1, y0: y, y1: y, used: true });
    }
    for (const r of open) if (!r.used || r.y1 < y) { if (r.y1 < y) rects.push(r); }
    open = still.map(r => ({ ...r, used: false }));
  }
  rects.push(...open);
  return rects.map(r => ({ x: r.x0, y: r.y0, w: r.x1 - r.x0 + 1, h: r.y1 - r.y0 + 1 })).filter(r => r.w >= MIN_W && r.h >= MIN_H);
}

const contains = (a, b, t = 2) => a.x <= b.x + t && a.y <= b.y + t && a.x + a.w >= b.x + b.w - t && a.y + a.h >= b.y + b.h - t && a.w * a.h > b.w * b.h * 1.05;

function kindOf(r, W, H, depth) {
  const area = (r.w * r.h) / (W * H);
  if (depth === 0 && r.w >= 0.85 * W && r.h <= 0.14 * H) return 'band';
  if (depth === 0 && r.h >= 0.55 * H && r.w <= 0.3 * W && (r.x <= 0.02 * W || r.x + r.w >= 0.98 * W)) return 'rail';
  if (r.h <= 0.06 * H && r.w >= 0.25 * W) return 'row';
  if (depth >= 1 && area <= 0.06 && r.w / r.h >= 0.4 && r.w / r.h <= 8) return 'tile';
  return 'panel';
}

/** The rectangles of the picture as a tree (children inside parents): [{ kind, x, y, w, h, fill, children }] in the coordinates of img. */
function rectangleTree(img) {
  const { width: w, height: h } = img; const g = colourGroups(img); const flat = [];
  for (let group = 0; group < g.colours.length; group++) {
    const { list, labels } = areas(g.ids, w, h, group);
    for (const a of list) {
      if (a.w < MIN_W || a.h < MIN_H || a.count < MIN_AREA) continue;
      const fill = hex(g.colours[group]);
      if (a.hull / (a.w * a.h) >= SOLID) flat.push({ x: a.x, y: a.y, w: a.w, h: a.h, fill, density: a.count / (a.w * a.h) });
      else for (const r of decompose(a, labels, w)) if (r.w * r.h >= MIN_AREA) flat.push({ ...r, fill, density: 1 });
    }
  }
  flat.sort((a, b) => b.w * b.h - a.w * a.h);
  const nodes = flat.map(r => ({ ...r, children: [], depth: 0, kind: '' }));
  for (let i = 0; i < nodes.length; i++) {
    let parent = null;
    for (let j = i - 1; j >= 0; j--) if (contains(nodes[j], nodes[i]) && (!parent || nodes[j].w * nodes[j].h < parent.w * parent.h)) parent = nodes[j];
    if (parent) { parent.children.push(nodes[i]); nodes[i].parentNode = parent; }
  }
  // Words and lines of text in a bright colour look like rectangles to this method. What is thin, sparse (glyphs fill under half of its box) and holds nothing is text.
  const dropText = (n) => { n.children = n.children.filter(c => { dropText(c); return !(c.density < TEXT_DENSITY && c.children.length === 0); }); };
  nodes.filter(n => !n.parentNode).forEach(dropText);
  let roots = nodes.filter(n => !n.parentNode && !(n.density < TEXT_DENSITY && n.children.length === 0));
  // The page itself is a rectangle too (the ground colour spans it): when one rectangle covers the page, its children are the top level.
  for (let guard = 0; guard < 3 && roots.length === 1 && (roots[0].w * roots[0].h) / (w * h) >= 0.9; guard++) roots = roots[0].children;
  const label = (n, depth) => { n.depth = depth; n.kind = kindOf(n, w, h, depth); n.children.sort((a, b) => a.y - b.y || a.x - b.x); n.children.forEach(c => label(c, depth + 1)); };
  roots.forEach(r => label(r, 0)); roots.sort((a, b) => a.y - b.y || a.x - b.x);
  return { roots, ground: hex(g.colours[g.ground]) };
}

/** Siblings of the same size (within 10 %) and fill, counted: [{ count, w, h, fill, kind, xs, ys }]. */
function repeats(nodes) {
  const groups = [];
  for (const n of nodes) {
    const g = groups.find(x => x.fill === n.fill && Math.abs(x.w - n.w) <= 0.1 * x.w && Math.abs(x.h - n.h) <= 0.1 * x.h);
    if (g) { g.count++; g.xs.push(n.x); g.ys.push(n.y); } else groups.push({ kind: n.kind, fill: n.fill, w: n.w, h: n.h, count: 1, xs: [n.x], ys: [n.y] });
  }
  return groups.filter(x => x.count > 1);
}
const out = (n, k) => ({ kind: n.kind, x: Math.round(n.x * k), y: Math.round(n.y * k), w: Math.round(n.w * k), h: Math.round(n.h * k), fill: n.fill, repeats: repeats(n.children).map(r => ({ ...r, w: Math.round(r.w * k), h: Math.round(r.h * k), xs: r.xs.map(v => Math.round(v * k)), ys: r.ys.map(v => Math.round(v * k)) })), children: n.children.map(c => out(c, k)) });

/** Facts of one image: { width, height, ground, groundShare, meanLum, accent, palette, regions, repeats }. */
export function measureImage(img) {
  const stats = analyze(img);
  const k = img.width > WORK_WIDTH ? img.width / WORK_WIDTH : 1;
  const small = k > 1 ? resize(img, WORK_WIDTH, Math.max(8, Math.round(img.height / k))) : img;
  const { roots, ground } = rectangleTree(small); const scale = img.width / small.width;
  return { width: img.width, height: img.height, ground: stats.ground.hex, groundShare: stats.ground.share, meanLum: stats.meanLum, accent: stats.accent?.hex || null,
    palette: stats.palette.map(p => ({ hex: p.hex, share: p.share })), regions: roots.map(r => out(r, scale)), repeats: repeats(roots).map(r => ({ ...r, w: Math.round(r.w * scale), h: Math.round(r.h * scale), xs: r.xs.map(v => Math.round(v * scale)), ys: r.ys.map(v => Math.round(v * scale)) })), groundMeasured: ground };
}

const pct = (v) => `${Math.round(v * 1000) / 10} %`;
/** Keeps the table readable: removes the smallest leaf rectangles until at most `max` remain; returns how many were left out. */
function capTree(roots, max) {
  const all = (nodes, parent, list = []) => { for (const n of nodes) { list.push({ n, parent }); all(n.children, n, list); } return list; };
  let omitted = 0; let list = all(roots, null);
  while (list.length > max) {
    const leaves = list.filter(x => !x.n.children.length); const small = leaves.reduce((a, b) => (a.n.w * a.n.h <= b.n.w * b.n.h ? a : b));
    const holder = small.parent ? small.parent.children : roots; holder.splice(holder.indexOf(small.n), 1); omitted++; list = all(roots, null);
  }
  return omitted;
}
function rows(nodes, prefix = '') {
  const lines = [];
  nodes.forEach((n, i) => { const id = `${prefix}${i + 1}`; lines.push(`| ${id} | ${n.kind} | ${n.x} | ${n.y} | ${n.w} | ${n.h} | ${n.fill || ''} |`); lines.push(...rows(n.children, `${id}.`)); });
  return lines;
}
const repeatLines = (list, label) => list.map(g => `- ${label}: ${g.count} x ${g.kind} of ${g.w} x ${g.h} px, fill ${g.fill}, at x ${g.xs.join(' / ')}${new Set(g.ys).size === 1 ? `, y ${g.ys[0]}` : `, y ${g.ys.join(' / ')}`}`);
const nestedRepeats = (nodes, prefix = '') => nodes.flatMap((n, i) => [...repeatLines(n.repeats, `inside region ${prefix}${i + 1} (${n.kind})`), ...nestedRepeats(n.children, `${prefix}${i + 1}.`)]);

/** Writes docs/design/MEASURED.md and measured.json for every reference image; returns the facts. dirs: where the reference images are. */
export function measureProject(root, { dirs = REFERENCE_DIRS, write = true } = {}) {
  const images = []; const seen = new Set();
  for (const d of dirs) {
    let names = []; try { names = fs.readdirSync(path.join(root, d)).filter(f => /\.png$/i.test(f)).sort(); } catch { /* no such folder */ }
    for (const n of names) if (!seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); images.push({ name: n, file: path.join(root, d, n), dir: d }); }
  }
  const result = []; const problems = [];
  for (const im of images) {
    try { result.push({ image: im.name, dir: im.dir, ...measureImage(loadImage(im.file)) }); }
    catch (e) { problems.push(`${im.name}: ${e.message}`); }
  }
  if (write && result.length) {
    const md = ['# Measured facts of the mockups', '',
      'Written by `mxtox mockup-measure` from the reference images. Rectangles are found by colour; text and icons are NOT read. Positions and sizes are in pixels of the original image (x, y = top left).',
      'Use them as facts about size, position, colour and repeated elements, and look at the image for what the rectangles hold. Regenerate after a mockup changes.', ''];
    for (const r of result) {
      md.push(`## ${r.image} (${r.width} x ${r.height} px)`, '',
        `Ground ${r.ground} (${pct(r.groundShare)} of the pixels) · mean brightness ${r.meanLum} · accent ${r.accent || 'none found'} · palette: ${r.palette.map(p => `${p.hex} ${pct(p.share)}`).join(', ')}`, '');
      const lines = [...repeatLines(r.repeats, 'page level'), ...nestedRepeats(r.regions)];
      if (lines.length) md.push('Repeated elements (same size and fill):', ...lines, '');
      const shown = JSON.parse(JSON.stringify(r.regions)); const omitted = capTree(shown, MAX_ROWS);
      md.push('| # | kind | x | y | w | h | fill |', '|---|---|---|---|---|---|---|', ...rows(shown), '');
      if (omitted) md.push(`(${omitted} smaller rectangles are not listed; all of them are in docs/design/measured.json)`, '');
    }
    fs.mkdirSync(path.join(root, 'docs/design'), { recursive: true });
    fs.writeFileSync(path.join(root, MEASURED_FILE), md.join('\n') + '\n');
    fs.writeFileSync(path.join(root, MEASURED_JSON), JSON.stringify({ images: result }, null, 1) + '\n');
  }
  return { images: result, problems };
}
