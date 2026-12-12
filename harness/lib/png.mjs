// Minimal PNG codec for the design checks (Node built-ins only: zlib). Reads 8/16-bit grey, grey+alpha, RGB, RGBA and
// palette images (1/2/4/8 bit), non-interlaced; writes 8-bit RGBA with adaptive row filters. Used to measure how close a
// built page looks to its reference screenshot and to put the two side by side in the stage report.
import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function isPng(buf) { return Buffer.isBuffer(buf) && buf.length > 8 && buf.subarray(0, 8).equals(SIGNATURE); }

/** Width and height from the header only (no decoding): the first 24 bytes of the file are enough. */
export function pngSize(buf) {
  if (!isPng(buf) || buf.length < 24) throw new Error('Not a PNG file.');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };

/** Decodes a PNG into { width, height, data } with data = RGBA bytes (width * height * 4). */
export function decodePng(buf) {
  if (!isPng(buf)) throw new Error('Not a PNG file.');
  let pos = 8, header = null, palette = null, trns = null; const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8), body = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
  }
  if (!header) throw new Error('PNG has no header.');
  const { width, height, depth, color, interlace } = header;
  if (interlace) throw new Error('Interlaced PNG is not supported.');
  if (!CHANNELS[color] || ![1, 2, 4, 8, 16].includes(depth)) throw new Error(`Unsupported PNG format (color ${color}, depth ${depth}).`);
  if (!width || !height) throw new Error('PNG has no pixels.');
  if (width * height > 64_000_000) throw new Error('PNG is too large.');
  const channels = CHANNELS[color], bitsPerPixel = channels * depth, bpp = Math.max(1, bitsPerPixel >> 3), stride = Math.ceil(width * bitsPerPixel / 8);
  // a hostile file can declare 1x1 and inflate to gigabytes: never accept more data than the header describes
  let raw; try { raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * height + 1024 }); } catch (e) { throw new Error(`PNG data is invalid or larger than its header says (${e.code || e.message}).`); }
  if (raw.length < (stride + 1) * height) throw new Error('PNG data is truncated.');
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride, up = dst - stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[src + x], a = x >= bpp ? px[dst + x - bpp] : 0, b = y ? px[up + x] : 0, c = x >= bpp && y ? px[up + x - bpp] : 0;
      px[dst + x] = (ft === 0 ? v : ft === 1 ? v + a : ft === 2 ? v + b : ft === 3 ? v + ((a + b) >> 1) : ft === 4 ? v + paeth(a, b, c) : (() => { throw new Error(`Bad PNG filter ${ft}.`); })()) & 0xff;
    }
  }
  const out = new Uint8Array(width * height * 4);
  const sample = (y, i) => { // i-th sample of row y, scaled to 0..255 (palette index stays an index)
    if (depth === 8) return px[y * stride + i];
    if (depth === 16) return px[y * stride + i * 2];
    const bit = i * depth, byte = px[y * stride + (bit >> 3)], shift = 8 - depth - (bit & 7);
    return (byte >> shift) & ((1 << depth) - 1);
  };
  const scale = depth < 8 && color !== 3 ? 255 / ((1 << depth) - 1) : 1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    if (color === 3) {
      const idx = sample(y, x); out[o] = palette?.[idx * 3] ?? 0; out[o + 1] = palette?.[idx * 3 + 1] ?? 0; out[o + 2] = palette?.[idx * 3 + 2] ?? 0; out[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
    } else if (color === 0 || color === 4) {
      const g = Math.round(sample(y, x * channels) * scale); out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = color === 4 ? sample(y, x * channels + 1) : 255;
    } else {
      out[o] = Math.round(sample(y, x * channels) * scale); out[o + 1] = Math.round(sample(y, x * channels + 1) * scale); out[o + 2] = Math.round(sample(y, x * channels + 2) * scale); out[o + 3] = color === 6 ? sample(y, x * channels + 3) : 255;
    }
  }
  return { width, height, data: out };
}

const chunk = (type, body) => { const head = Buffer.alloc(8); head.writeUInt32BE(body.length, 0); head.write(type, 4, 'latin1'); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0); return Buffer.concat([head, body, crc]); };

/** Encodes RGBA bytes as an 8-bit RGBA PNG. filter: 'adaptive' (default) or a fixed filter type 0..4. */
export function encodePng(width, height, rgba, { filter = 'adaptive', level = 6 } = {}) {
  const stride = width * 4, rows = Buffer.alloc((stride + 1) * height);
  const prev = Buffer.alloc(stride), cur = Buffer.alloc(stride), trial = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    for (let i = 0; i < stride; i++) { cur[i] = rgba[y * stride + i]; prev[i] = y ? rgba[(y - 1) * stride + i] : 0; }
    const apply = (type, target) => { for (let i = 0; i < stride; i++) { const a = i >= 4 ? cur[i - 4] : 0, b = prev[i], c = i >= 4 ? prev[i - 4] : 0; target[i] = (cur[i] - (type === 0 ? 0 : type === 1 ? a : type === 2 ? b : type === 3 ? ((a + b) >> 1) : paeth(a, b, c))) & 0xff; } };
    let best = filter === 'adaptive' ? 0 : Number(filter), bestSum = Infinity;
    if (filter === 'adaptive') for (let t = 0; t < 5; t++) { apply(t, trial); let s = 0; for (let i = 0; i < stride; i++) s += trial[i] < 128 ? trial[i] : 256 - trial[i]; if (s < bestSum) { bestSum = s; best = t; } }
    rows[y * (stride + 1)] = best; apply(best, trial); trial.copy(rows, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows, { level })), chunk('IEND', Buffer.alloc(0))]);
}

/** Area-average downscale (box filter); upscaling falls back to nearest neighbour. Keeps the aspect unless both sizes are given. */
export function resize(img, newW, newH) {
  const { width: w, height: h, data } = img; newW = Math.max(1, Math.round(newW)); newH = Math.max(1, Math.round(newH));
  const out = new Uint8Array(newW * newH * 4);
  for (let y = 0; y < newH; y++) {
    const y0 = Math.floor(y * h / newH), y1 = Math.max(y0 + 1, Math.floor((y + 1) * h / newH));
    for (let x = 0; x < newW; x++) {
      const x0 = Math.floor(x * w / newW), x1 = Math.max(x0 + 1, Math.floor((x + 1) * w / newW));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1 && yy < h; yy++) for (let xx = x0; xx < x1 && xx < w; xx++) { const o = (yy * w + xx) * 4; r += data[o]; g += data[o + 1]; b += data[o + 2]; a += data[o + 3]; n++; }
      const o = (y * newW + x) * 4; n = n || 1; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { width: newW, height: newH, data: out };
}
export const fitWidth = (img, maxW) => img.width <= maxW ? img : resize(img, maxW, img.height * maxW / img.width);

/** Two images side by side at the same height (left = reference, right = built), separated by a coloured bar. */
export function sideBySide(left, right, { height = 640, gap = 10, bar = [20, 200, 170, 255], maxWidth = 1800 } = {}) {
  const scaled = (img) => resize(img, Math.max(1, Math.round(img.width * Math.min(height, img.height) / img.height)), Math.min(height, img.height));
  let a = scaled(left), b = scaled(right); const h = Math.max(a.height, b.height);
  const total = a.width + gap + b.width; if (total > maxWidth) { const k = maxWidth / total; a = resize(a, a.width * k, a.height * k); b = resize(b, b.width * k, b.height * k); }
  const H = Math.max(a.height, b.height), G = Math.max(4, Math.round(gap * (total > maxWidth ? maxWidth / total : 1))), W = a.width + G + b.width;
  const out = new Uint8Array(W * H * 4); for (let i = 0; i < out.length; i += 4) { out[i] = 90; out[i + 1] = 90; out[i + 2] = 90; out[i + 3] = 255; }
  const put = (img, ox) => { for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) { const s = (y * img.width + x) * 4, d = (y * W + ox + x) * 4; out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2]; out[d + 3] = 255; } };
  put(a, 0); put(b, a.width + G);
  for (let y = 0; y < H; y++) for (let x = a.width; x < a.width + G; x++) { const d = (y * W + x) * 4; out[d] = bar[0]; out[d + 1] = bar[1]; out[d + 2] = bar[2]; out[d + 3] = bar[3]; }
  return { width: W, height: H, data: out, leftWidth: a.width, rightWidth: b.width, unused: h };
}
