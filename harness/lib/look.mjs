// Measures what a screen LOOKS like (dominant ground colour, palette, accent colour, how much structure it has) so that a
// built page can be compared with the reference screenshot it must follow. The numbers cannot tell whether a layout is
// good; they do catch the failure that matters most: an app that still wears the framework's default look while the
// design is dark navy with teal accents. Pure functions on decoded images (see png.mjs); no dependencies.
import fs from 'node:fs';
import { decodePng } from './png.mjs';

const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** sRGB (0..255) to CIE Lab (D65). */
export function rgbToLab(r, g, b) {
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, y = 0.2126 * R + 0.7152 * G + 0.0722 * B, z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const fx = f(x), fy = f(y), fz = f(z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}
export const deltaE = (p, q) => Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
const hueOf = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return Math.round(((h * 60) + 360) % 360); };
const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const hex = ([r, g, b]) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
const BINS = 4096; // 4 bits per channel

/** Decodes a PNG file from disk. */
export const loadImage = (file) => decodePng(fs.readFileSync(file));

/** Look statistics of one image. Samples a grid (about 400k pixels at most), so a tall full-page capture is cheap. */
export function analyze(img) {
  const { width: w, height: h, data } = img; const k = Math.max(1, Math.floor(Math.sqrt((w * h) / 400000)));
  const count = new Float64Array(BINS), sum = new Float64Array(BINS * 3); let n = 0, lumSum = 0, accent = 0, edges = 0, edgeN = 0;
  const accents = new Map();
  for (let y = 0; y < h; y += k) for (let x = 0; x < w; x += k) {
    const o = (y * w + x) * 4; const r = data[o], g = data[o + 1], b = data[o + 2];
    const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    count[bin]++; sum[bin * 3] += r; sum[bin * 3 + 1] += g; sum[bin * 3 + 2] += b; n++;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b; lumSum += lum;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx - mn > 70 && mx > 90) { accent++; accents.set(bin, (accents.get(bin) || 0) + 1); }
    if (x + k < w) { const o2 = o + k * 4; if (Math.abs(lum - (0.2126 * data[o2] + 0.7152 * data[o2 + 1] + 0.0722 * data[o2 + 2])) > 24) edges++; edgeN++; }
  }
  const mean = (i) => [sum[i * 3] / count[i], sum[i * 3 + 1] / count[i], sum[i * 3 + 2] / count[i]];
  const top = [...count.keys()].filter(i => count[i]).sort((a, b) => count[b] - count[a]).slice(0, 8).map(i => ({ hex: hex(mean(i)), share: +(count[i] / n).toFixed(4), rgb: mean(i).map(Math.round) }));
  const accentList = [...accents.entries()].sort((a, b) => b[1] - a[1]);
  const accentBin = accentList[0];
  // the top accent colours, merged by hue (a chart or badge in another colour must not hide the brand colour)
  const hues = []; for (const [bin, c] of accentList) { const rgb = mean(bin).map(Math.round), hue = hueOf(rgb); const hit = hues.find(x => hueGap(x.hue, hue) < 25); if (hit) hit.share += c / n; else if (hues.length < 4) hues.push({ hue, hex: hex(rgb), share: c / n }); }
  const ground = top[0] || { rgb: [0, 0, 0], hex: '#000000', share: 0 };
  const acc = accentBin ? mean(accentBin[0]).map(Math.round) : null;
  // colour clusters (bins that hold at least 0.15% of the pixels) with their Lab value, for the soft palette comparison
  const clusters = [...count.keys()].filter(i => count[i] / n >= 0.0015).sort((p, q) => count[q] - count[p]).slice(0, 400).map(i => { const m = mean(i); return { share: count[i] / n, lab: rgbToLab(...m) }; });
  return { width: w, height: h, samples: n, meanLum: +(lumSum / n / 255).toFixed(4), ground: { ...ground, lab: rgbToLab(...ground.rgb) }, palette: top, accentShare: +(accent / n).toFixed(4), accentHues: hues.map(x => ({ ...x, share: +x.share.toFixed(4) })), accent: acc ? { hex: hex(acc), rgb: acc, lab: rgbToLab(...acc) } : null, edgeShare: +(edges / Math.max(1, edgeN)).toFixed(4), clusters };
}

/** How alike two looks are: palette overlap (1 = identical colour mix), ground colour distance (Lab delta E), mean brightness gap, accent distance. */
/** Share of the picture that is painted in colours the other picture also uses (shades closer than `tolerance` delta E count as the same colour). */
export function paletteOverlap(a, b, tolerance = 14) {
  const left = a.map(c => c.share), right = b.map(c => c.share), pairs = [];
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) { const d = deltaE(a[i].lab, b[j].lab); if (d <= tolerance) pairs.push([d, i, j]); }
  pairs.sort((p, q) => p[0] - q[0]); let total = 0;
  for (const [, i, j] of pairs) { const t = Math.min(left[i], right[j]); if (t > 0) { total += t; left[i] -= t; right[j] -= t; } }
  return total;
}

export function compareLooks(a, b) {
  return {
    paletteOverlap: +paletteOverlap(a.clusters, b.clusters).toFixed(3),
    groundDeltaE: +deltaE(a.ground.lab, b.ground.lab).toFixed(1),
    brightnessGap: +Math.abs(a.meanLum - b.meanLum).toFixed(3),
    accentDeltaE: a.accent && b.accent ? +deltaE(a.accent.lab, b.accent.lab).toFixed(1) : null,
    // the design's main accent colour (by hue) must show up among the page's accent colours
    accentHueGap: a.accentHues?.length && a.accentHues[0].share >= 0.004 ? (b.accentHues?.length ? Math.min(...b.accentHues.map(x => hueGap(x.hue, a.accentHues[0].hue))) : 180) : null,
  };
}

/** Thresholds of the design gate (calibrated on the Intelligence Center X mockups and the Mendix default look; see tests).
 *  minEdgeShare / minEdgeRatio: a page with hardly any content (share of pixels next to a brightness edge: mockups 0.04-0.09, the
 *  built pilot pages 0.006-0.03) is not a page. accentBlockShare: the design's brand colour is only a hard requirement when it is
 *  clearly used in the design (at least that share of the pixels). */
export const LOOK_LIMITS = { groundDeltaE: 30, paletteOverlap: 0.25, brightnessGap: 0.4, accentHueGap: 50, minEdgeShare: 0.004, minEdgeRatio: 0.1, accentBlockShare: 0.008 };
/** Verdict for one built screenshot against one reference: which limits it breaks, in plain words. */
export function lookProblems(cmp, ref, built, limits = LOOK_LIMITS) {
  const out = [];
  if (cmp.groundDeltaE > limits.groundDeltaE) out.push(`the page ground colour is ${built.ground.hex} but the design's is ${ref.ground.hex} (colour distance ${cmp.groundDeltaE}, limit ${limits.groundDeltaE})`);
  if (cmp.brightnessGap > limits.brightnessGap) out.push(`the page is ${built.meanLum > ref.meanLum ? 'much lighter' : 'much darker'} than the design (brightness ${built.meanLum} against ${ref.meanLum})`);
  if (cmp.paletteOverlap < limits.paletteOverlap) out.push(`only ${Math.round(cmp.paletteOverlap * 100)}% of the colour mix matches the design (at least ${Math.round(limits.paletteOverlap * 100)}% expected)`);
  if (built.edgeShare < Math.max(limits.minEdgeShare, limits.minEdgeRatio * ref.edgeShare)) out.push(`the page shows hardly any content (structure ${built.edgeShare} against ${ref.edgeShare} in the design): a blank or unfinished page`);
  return out;
}
/** The design's accent (brand) colour does not show up on the page. Text for the report; see accentBlocking for whether it fails the gate. */
export function accentProblem(cmp, ref, built, limits = LOOK_LIMITS) {
  if (cmp.accentHueGap == null || cmp.accentHueGap <= limits.accentHueGap) return '';
  return `the design's accent colour ${ref.accentHues[0].hex} does not appear on the page (its accent colours: ${(built.accentHues || []).map(x => x.hex).join(', ') || 'none'})`;
}
/** The accent colour fails the gate when the design uses it clearly and the page wears another accent instead (the framework's default blue on a red design).
 *  A page with no accent at all, or a design that barely uses its accent, stays a warning: that is not enough evidence. */
export function accentBlocking(cmp, ref, built, limits = LOOK_LIMITS) {
  return Boolean(accentProblem(cmp, ref, built, limits)) && (ref.accentHues?.[0]?.share || 0) >= limits.accentBlockShare && (built.accentHues || []).some(h => h.share >= 0.001);
}
