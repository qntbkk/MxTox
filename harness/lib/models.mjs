// Model catalog of the LLM gateway: the prices (EUR per 1M tokens) parsed from the table the gateway publishes, a price tier for every
// model, and the cost of a token usage. Zero dependencies: the MxTox CLI, the engines and the MxAgentic app all read the same catalog.
//
// Where the table comes from: MXTOX_PRICE_FILE (the MxAgentic app points it at the full table of the operator's gateway, which is not
// part of this repository), else data/default-prices.txt, a few public Claude prices so that the harness works on its own.
//
// The table lists several rows per model (one per context band). A model keeps all its bands; the headline price is the band for the
// shortest context, which is what almost every call of a build uses.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PRICE_FILE = path.join(here, '..', 'data', 'default-prices.txt');
const BOM = String.fromCharCode(0xFEFF);

const PROVIDERS = { nova: 'Amazon Nova', gpt: 'OpenAI GPT', claude: 'Anthropic Claude', gemini: 'Google Gemini' };
export const providerName = (p) => PROVIDERS[p] || p;
/** Price tier by what one million input tokens cost (EUR). It says how expensive a model is, not how good it is. */
export const TIERS = ['light', 'standard', 'senior', 'premium'];
export function tierOf(input) { return input < 0.5 ? 'light' : input < 3 ? 'standard' : input < 6.5 ? 'senior' : 'premium'; }

const num = (t) => { const s = String(t ?? '').trim().replace(',', '.'); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };

/** "≤ 200k" / "> 200k" (two tokens) or "lte_272k" / "gt_100k" (one token) at tokens[i]: { band, next } or null. */
function readBand(tokens, i) {
  const t = tokens[i] || '';
  let m = /^(lte|gt)_(\d+)k$/.exec(t); if (m) return { band: { op: m[1] === 'lte' ? '<=' : '>', tokens: Number(m[2]) * 1000, label: `${m[1] === 'lte' ? '≤' : '>'} ${m[2]}k` }, next: i + 1 };
  m = /^(≤|<=|>)$/.exec(t); const k = /^(\d+)k$/.exec(tokens[i + 1] || '');
  if (m && k) return { band: { op: m[1] === '>' ? '>' : '<=', tokens: Number(k[1]) * 1000, label: `${m[1] === '<=' ? '≤' : m[1]} ${k[1]}k` }, next: i + 2 };
  return null;
}
const PRICE_COLUMNS = {
  nova: ['input', 'output'],
  gpt: ['input', 'output', 'cacheRead'],
  claude: ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h', 'webSearchPer1k'],
  gemini: ['input', 'output', 'cacheRead'],            // text columns; image, audio and video columns follow in the table and are not needed here
};
const FAMILY = [[/fable/, 'Fable'], [/opus/, 'Opus'], [/sonnet/, 'Sonnet'], [/haiku/, 'Haiku']];

/** "claude-opus-5-5" -> "Claude Opus 5.5", "claude-3.5-haiku" -> "Claude 3.5 Haiku", "gpt-6.1-sol" -> "GPT 6.1 Sol". */
export function labelOf(id) {
  const words = String(id).replace(/^amazon\./, '').replace(/-v\d+:\d+$/, '').split('-');
  const out = []; let version = [];
  const flush = () => { if (version.length) { out.push(version.join('.')); version = []; } };
  for (const w of words) { if (/^\d+(\.\d+)*$/.test(w)) version.push(w); else { flush(); out.push(w); } }
  flush();
  const cap = (w) => (/^\d/.test(w) ? w : w === 'gpt' ? 'GPT' : w.charAt(0).toUpperCase() + w.slice(1));
  return out.map(cap).join(' ');
}

/**
 * Parses the pasted price table. Sections start with a line "Nova", "Gpt", "Claude" or "Gemini"; a data row is "<model id>
 * [context band] <numbers...>" where an empty column is an extra space. Header lines (no numbers) are skipped.
 * Returns { models: [...], warnings: [...] }.
 */
export function parseGatewayPrices(text) {
  const models = new Map(); const warnings = [];
  let provider = '';
  for (const raw of String(text || '').replace(BOM, '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) continue;
    const head = /^\s*(Nova|Gpt|Claude|Gemini)\s*$/i.exec(line);
    if (head) { provider = head[1].toLowerCase(); continue; }
    if (!provider) continue;
    const tokens = line.trim().split(' ');
    const id = tokens[0];
    if (!/^[A-Za-z][A-Za-z0-9._:-]*$/.test(id) || /^(Model|Total|Text|Cached|Cache|Image|Audio|Video|Web|Maps)$/i.test(id)) continue;
    if (/embedding/i.test(id)) continue;                                           // not a chat model (different columns)
    const band = readBand(tokens, 1);
    const values = tokens.slice(band ? band.next : 1).map(num);
    if (values.filter(v => v !== null).length < 2) continue;                      // a header or a wrapped line
    const cols = PRICE_COLUMNS[provider]; const price = {};
    cols.forEach((c, i) => { if (values[i] !== null && values[i] !== undefined) price[c] = values[i]; });
    if (price.input === undefined || price.output === undefined) { warnings.push(`${id}: no input/output price in "${line.trim().slice(0, 80)}"`); continue; }
    const entry = models.get(id) || { id, provider, label: labelOf(id), bands: [] };
    entry.bands.push({ ...(band ? { op: band.band.op, tokens: band.band.tokens, label: band.band.label } : { op: '', tokens: 0, label: entry.bands.length ? `variant ${entry.bands.length + 1}` : '' }), ...price });
    models.set(id, entry);
  }
  const list = [...models.values()].map(m => {
    // the headline band: the one for the shortest context ("≤"); when only one exists, that one
    const low = m.bands.find(b => b.op === '<=') || m.bands[0];
    const family = m.provider === 'claude' ? (FAMILY.find(([re]) => re.test(m.id)) || [])[1] || '' : '';
    return { ...m, family, input: low.input, output: low.output, cacheRead: low.cacheRead ?? null, cacheWrite5m: low.cacheWrite5m ?? null, cacheWrite1h: low.cacheWrite1h ?? null,
      tier: tierOf(low.input), claudeCode: m.provider === 'claude' ? 'native' : 'gateway' };
  });
  return { models: list.sort((a, b) => a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id)), warnings };
}

let memo = null;
/** The catalog from a price file (default: the one that ships with the harness). Cached until the file changes. */
export function loadCatalog(file = process.env.MXTOX_PRICE_FILE || PRICE_FILE) {
  let st; try { st = fs.statSync(file); } catch { return { models: [], warnings: [`No price table at ${file}`], file, byId: new Map() }; }
  if (memo && memo.file === file && memo.mtime === st.mtimeMs && memo.size === st.size) return memo.value;
  const parsed = parseGatewayPrices(fs.readFileSync(file, 'utf8'));
  const value = { ...parsed, file, byId: new Map(parsed.models.map(m => [m.id, m])) };
  memo = { file, mtime: st.mtimeMs, size: st.size, value };
  return value;
}

/** Model id the way Claude Code is told: "claude-opus-5-5[1m]" is the 1M-context tier of "claude-opus-5-5". */
export const baseModelId = (id) => String(id || '').replace(/\[[^\]]*\]$/, '');

/** The price band of a model for a context of the given size (tokens). Unknown models give null. */
export function priceOf(catalog, id, contextTokens = 0) {
  const m = catalog.byId.get(baseModelId(id)); if (!m) return null;
  const hit = m.bands.find(b => (b.op === '<=' && contextTokens <= b.tokens) || (b.op === '>' && contextTokens > b.tokens));
  return hit || m.bands.find(b => b.op === '<=') || m.bands[0];
}

/**
 * Cost in EUR of a usage { input, output, cacheRead, cacheWrite } at a price band. cacheWrite is priced with the lifetime the engine
 * asks for (ttl '1h' by default: long runs use the 1-hour cache, see promptCache in mxagentic.config.json). A missing cache price
 * falls back to the usual ratios of the input price (read 10 %, write 125 % / 200 %).
 */
export function costEur(usage, price, ttl = '1h') {
  if (!price) return 0;
  const write = ttl === '5m' ? (price.cacheWrite5m ?? price.input * 1.25) : (price.cacheWrite1h ?? price.input * 2);
  return (((usage.input || 0) * price.input) + ((usage.output || 0) * price.output) + ((usage.cacheRead || 0) * (price.cacheRead ?? price.input * 0.1)) + ((usage.cacheWrite || 0) * write)) / 1e6;
}

/** Models usable as the main model of an agent: Claude models of the current generation that the engines already run. */
export const isClaude = (id) => /^claude-/.test(baseModelId(id));
