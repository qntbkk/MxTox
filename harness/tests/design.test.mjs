import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { decodePng, encodePng, resize, sideBySide, isPng, pngSize } from '../lib/png.mjs';
import { analyze, compareLooks, lookProblems, accentProblem, accentBlocking, paletteOverlap, LOOK_LIMITS } from '../lib/look.mjs';
import { parseScreens, designEvidence, designEvidenceFindings } from '../lib/design-compare.mjs';
import { Ledger } from '../lib/ledger.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mxtox-design-'));
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
// A screenshot-like picture: a flat ground, an accent bar on top and a grid of cards (so that it has structure like a real page).
const page = (w, h, ground, accent, cards = true) => { const px = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; let c = y < 12 && accent ? accent : ground; if (cards && y >= 40 && ((x >> 4) & 1) && ((y >> 4) & 1) && y < h - 20) { const k = ground[0] + ground[1] + ground[2] > 384 ? -60 : 40; c = [Math.max(0, Math.min(255, ground[0] + k)), Math.max(0, Math.min(255, ground[1] + k)), Math.max(0, Math.min(255, ground[2] + k))]; } px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255; } return { width: w, height: h, data: px }; };
const png = (img) => Buffer.from(encodePng(img.width, img.height, img.data));
const NAVY = [13, 16, 53], TEAL = [0, 224, 176], LIGHT = [246, 246, 243], BLUE = [38, 74, 229], RED = [220, 30, 40], WHITE = [255, 255, 255];
const chunk = (type, body) => { const head = Buffer.alloc(8); head.writeUInt32BE(body.length, 0); head.write(type, 4, 'latin1'); const crc = Buffer.alloc(4); let c = 0xffffffff; for (const b of Buffer.concat([head.subarray(4), body])) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } crc.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0); return Buffer.concat([head, body, crc]); };
const rawPng = (w, h, depth, color, rows, extra = [], data = null) => { const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = color; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...extra, chunk('IDAT', data || zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]); };
const design = (d, screens) => { put(path.join(d, 'docs/design/DESIGN.md'), `## Screens\n| Reference image | Mendix page | Role |\n|---|---|---|\n${screens}\n`); };

test('png: every row filter round-trips, RGB and palette files are read, resize and side by side work', () => {
  const w = 37, h = 23, rgba = new Uint8Array(w * h * 4); for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 7 + (i >> 3) * 13 + (i % 5) * 31) & 255;
  for (const filter of [0, 1, 2, 3, 4, 'adaptive']) {
    const back = decodePng(Buffer.from(encodePng(w, h, rgba, { filter })));
    assert.equal(back.width, w); assert.equal(back.height, h); assert.deepEqual([...back.data], [...rgba], `filter ${filter}`);
  }
  const rgb = decodePng(rawPng(2, 1, 8, 2, [Buffer.from([0, 255, 0, 0, 0, 0, 255])]));
  assert.deepEqual([...rgb.data], [255, 0, 0, 255, 0, 0, 255, 255]);
  const pal = decodePng(rawPng(4, 1, 2, 3, [Buffer.from([0, 0b00011011])], [chunk('PLTE', Buffer.from([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]))]));
  assert.deepEqual([...pal.data.slice(0, 4)], [10, 20, 30, 255]); assert.deepEqual([...pal.data.slice(12, 16)], [100, 110, 120, 255]);
  assert.equal(isPng(Buffer.from('nope')), false); assert.throws(() => decodePng(Buffer.from('nope')), /Not a PNG/);
  assert.deepEqual(pngSize(png(page(300, 120, NAVY, TEAL))), { width: 300, height: 120 });
  const small = resize(page(100, 60, NAVY, null, false), 10, 6); assert.deepEqual([...small.data.slice(0, 3)], NAVY);
  const both = sideBySide(page(100, 50, NAVY, null), page(80, 50, LIGHT, null), { height: 50, gap: 6 }); assert.equal(both.height, 50); assert.ok(both.width >= 100 + 80 + 4);
});

test('png: a file that inflates to far more than its header declares is refused, so is an empty image', () => {
  const bomb = rawPng(1, 1, 8, 2, [], [], zlib.deflateSync(Buffer.alloc(8 * 1024 * 1024)));
  assert.ok(bomb.length < 20000); assert.throws(() => decodePng(bomb), /larger than its header|invalid/);
  assert.throws(() => decodePng(rawPng(0, 5, 8, 2, [Buffer.alloc(1)])), /no pixels/);
});

test('look: the same design in other shades matches, the framework default does not, and the problems are said in words', () => {
  const ref = analyze(page(400, 240, NAVY, TEAL)), shades = analyze(page(400, 240, [17, 20, 58], [0, 215, 170])), atlas = analyze(page(400, 240, LIGHT, BLUE));
  assert.ok(paletteOverlap(ref.clusters, shades.clusters) > 0.9);
  const same = compareLooks(ref, shades), off = compareLooks(ref, atlas);
  assert.deepEqual(lookProblems(same, ref, shades), []);
  assert.ok(off.paletteOverlap < 0.1 && off.groundDeltaE > 80);
  const problems = lookProblems(off, ref, atlas); assert.equal(problems.length, 3);
  assert.match(problems[0], /ground colour is #f6f6f3 but the design's is #0d1035/); assert.match(problems[1], /much lighter/);
  assert.match(accentProblem(off, ref, atlas), /accent colour #00e0b0 does not appear/);
  assert.equal(accentProblem(same, ref, shades), '');
  assert.ok(LOOK_LIMITS.groundDeltaE <= 30 && LOOK_LIMITS.paletteOverlap >= 0.2);
  // a blank page in the right colours is not a page
  const blank = analyze(page(400, 240, NAVY, null, false)); assert.match(lookProblems(compareLooks(ref, blank), ref, blank).join(' '), /hardly any content/);
  // the brand colour is a hard requirement when the design clearly uses it: a red design on the default blue page
  const red = analyze(page(400, 240, WHITE, RED)), blue = analyze(page(400, 240, WHITE, BLUE)), redToo = analyze(page(400, 240, WHITE, [210, 40, 50]));
  assert.equal(accentBlocking(compareLooks(red, blue), red, blue), true); assert.equal(accentBlocking(compareLooks(red, redToo), red, redToo), false);
  assert.equal(accentBlocking(compareLooks(red, analyze(page(400, 240, WHITE, null))), red, analyze(page(400, 240, WHITE, null))), false, 'no accent at all stays a warning');
});

test('DESIGN.md screens table: pages, roles, rows that are not pages, odd file names and notes', () => {
  const rows = parseScreens('# Design\n## screens\n| Reference image | Mendix page | Role |\n|---|---|---|\n| PG-01.png | Shop.Dashboard (wireframe design/x.html) | Director |\n| PG-01-mobile.png | Shop.Dashboard at 390 px | Director |\n| REF.png | Not a page: context only | none |\n| `Customer-360 [final].png` | e.g. the start page, wireframe x.html, Shop.Customer360 | PM |\n| [Bild äöü@2x.jpg](x.jpg) | Shop.Home | PM |\n| lost.png | the home screen | PM |\n\n## Other\n| a | b |\n');
  assert.deepEqual(rows.map(r => [r.reference, r.page]), [['PG-01.png', 'Shop.Dashboard'], ['PG-01-mobile.png', 'Shop.Dashboard'], ['REF.png', null], ['Customer-360 [final].png', 'Shop.Customer360'], ['Bild äöü@2x.jpg', 'Shop.Home'], ['lost.png', null]]);
  assert.equal(rows[0].role, 'Director'); assert.equal(rows[2].explicitNone, true); assert.deepEqual(parseScreens(''), []);
});

test('design evidence: missing, stale, copied and off-design screenshots fail; a faithful one passes; mobile references need no capture', () => {
  const d = tmp(); const ledger = new Ledger(path.join(d, '.mxtox/ledger.jsonl'));
  design(d, '| PG-01.png | Shop.Dashboard | Director |\n| PG-01-mobile.png | Shop.Dashboard at 390 px | Director |');
  put(path.join(d, 'source/documents/04-mockups/PG-01.png'), png(page(900, 500, NAVY, TEAL)));
  put(path.join(d, 'source/documents/04-mockups/PG-01-mobile.png'), png(page(390, 700, NAVY, TEAL)));
  assert.deepEqual(designEvidenceFindings(d, ledger).map(f => f.rule), ['DSG001']);
  const shot = path.join(d, 'docs/design/built/Dashboard-1440.png');
  put(shot, png(page(900, 500, LIGHT, BLUE)));
  const off = designEvidenceFindings(d, ledger); assert.deepEqual(off.map(f => f.rule), ['DSG003', 'DSG005']); assert.equal(off[1].severity, 'error', 'a red-or-teal design on the default blue is blocking');
  put(shot, fs.readFileSync(path.join(d, 'source/documents/04-mockups/PG-01.png')));
  assert.deepEqual(designEvidenceFindings(d, ledger).map(f => f.rule), ['DSG004']);
  // the same picture saved again by another encoder is still the reference
  put(shot, png(decodePng(fs.readFileSync(path.join(d, 'source/documents/04-mockups/PG-01.png')))));
  assert.deepEqual(designEvidenceFindings(d, ledger).map(f => f.rule), ['DSG004']);
  put(shot, png(page(900, 560, [17, 20, 58], [0, 215, 170])));
  assert.deepEqual(designEvidenceFindings(d, ledger), []);
  // a later model write that touches the page makes the picture old news
  put(path.join(d, 'mdlsource/60-pages.mdl'), 'CREATE PAGE Shop.Dashboard (Title: \'x\');');
  const old = new Date(Date.now() - 60000); fs.utimesSync(shot, old, old);
  ledger.add({ type: 'exec', ok: true, script: '60-pages.mdl' });
  const stale = designEvidenceFindings(d, ledger); assert.deepEqual(stale.map(f => f.rule), ['DSG002']); assert.match(stale[0].message, /60-pages\.mdl/);
  fs.utimesSync(shot, new Date(), new Date(Date.now() + 5000));
  assert.deepEqual(designEvidenceFindings(d, ledger), []);
  // side-by-side image for the reviewer and the report
  const ev = designEvidence(d, { ledger, compose: true });
  assert.equal(ev.pages[0].comparison, 'docs/progress/reports/design/Shop.Dashboard.png');
  const both = decodePng(fs.readFileSync(path.join(d, ev.pages[0].comparison))); assert.ok(both.width > both.height);
  // no design reference, nothing to compare
  const none = tmp(); assert.deepEqual(designEvidenceFindings(none, null), []); assert.equal(designEvidence(none).applies, false);
  fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(none, { recursive: true, force: true });
});

test('design evidence: a reference that cannot be used is an error, never a silent skip', () => {
  const d = tmp();
  design(d, '| PG-01.png | Shop.Dashboard | Director |\n| typo.png | Shop.Orders | PM |\n| photo.jpg | Shop.Photos | PM |\n| odd.png | the orders screen | PM |');
  put(path.join(d, 'source/documents/04-mockups/PG-01.png'), png(page(900, 500, NAVY, TEAL))); put(path.join(d, 'source/documents/04-mockups/photo.jpg'), 'not really a jpeg');
  put(path.join(d, 'docs/design/built/Dashboard-1440.png'), png(page(900, 500, [17, 20, 58], [0, 215, 170])));
  const f = designEvidenceFindings(d, null);
  assert.ok(f.some(x => x.rule === 'DSG006' && /typo\.png to Shop\.Orders, but no such image/.test(x.message)));
  assert.ok(f.some(x => x.rule === 'DSG006' && /photo\.jpg is not a PNG/.test(x.message)));
  assert.ok(f.some(x => x.rule === 'DSG006' && x.severity === 'warn' && /odd\.png names no Mendix page/.test(x.message)));
  assert.ok(!f.some(x => x.file === 'docs/design/built/Dashboard-1440.png'), 'the page that can be compared is fine');
  fs.rmSync(d, { recursive: true, force: true });
});

test('design evidence: a shot belongs to its page only (Dashboard_Manager is not Dashboard), desktop is told from mobile by width', () => {
  const d = tmp();
  design(d, '| PG-01.png | Shop.Dashboard | Director |\n| PG-02.png | Shop.Dashboard_Manager | PM |');
  put(path.join(d, 'source/documents/04-mockups/PG-01.png'), png(page(900, 500, NAVY, TEAL))); put(path.join(d, 'source/documents/04-mockups/PG-02.png'), png(page(900, 500, NAVY, TEAL)));
  put(path.join(d, 'docs/design/built/Dashboard_Manager-1440.png'), png(page(900, 500, [17, 20, 58], [0, 215, 170])));
  assert.deepEqual(designEvidenceFindings(d, null).map(f => `${f.rule} ${f.message.includes('Shop.Dashboard (') ? 'Dashboard' : 'Manager'}`), ['DSG001 Dashboard']);
  put(path.join(d, 'docs/design/built/Dashboard-after-approval-1440.png'), png(page(900, 500, [17, 20, 58], [0, 215, 170])));
  assert.deepEqual(designEvidenceFindings(d, null), []);
  // a mobile capture is no desktop evidence
  fs.rmSync(path.join(d, 'docs/design/built/Dashboard-after-approval-1440.png')); put(path.join(d, 'docs/design/built/Dashboard-390.png'), png(page(390, 800, [17, 20, 58], [0, 215, 170])));
  assert.deepEqual(designEvidenceFindings(d, null).map(f => f.rule), ['DSG001']);
  fs.rmSync(d, { recursive: true, force: true });
});

test('design deviations: only an operator decision that is really recorded lets a page differ', () => {
  const d = tmp();
  design(d, '| PG-01.png | Shop.Dashboard | Director |');
  put(path.join(d, 'source/documents/04-mockups/PG-01.png'), png(page(900, 500, NAVY, TEAL))); put(path.join(d, 'docs/design/built/Dashboard-1440.png'), png(page(900, 500, LIGHT, BLUE)));
  put(path.join(d, 'docs/design/deviations.json'), JSON.stringify([{ page: 'Shop.Dashboard', reason: 'light theme for the print layout', decision: 'Operator: the dashboard may use the light theme' }]));
  const forged = designEvidenceFindings(d, null); assert.ok(forged.some(f => f.rule === 'DSG003' && f.severity === 'error' && /not in the operator decisions/.test(f.message)));
  put(path.join(d, '.mxtox/decisions.md'), '# Human decisions\n\n- 2026-12-05T08:00:00Z Stage 5 answers from operator via Web:\nOperator: the dashboard may use the LIGHT theme\n');
  const approved = designEvidenceFindings(d, null); assert.ok(approved.length >= 1 && approved.every(f => f.severity === 'warn'), 'approved: visible but not blocking'); assert.match(approved[0].message, /approved deviation: light theme for the print layout/);
  fs.rmSync(d, { recursive: true, force: true });
});
