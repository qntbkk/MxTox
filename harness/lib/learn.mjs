// Scheduled harness learning: search GitHub for agent harnesses, remember what was already read (cache log),
// skip unchanged repos, and write PENDING proposals. Nothing changes the harness until the operator approves.
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_QUERIES = [
  'mendix agent harness', 'mxcli', 'claude code harness skills hooks', 'agent harness evals gates',
  'multi-agent orchestration claude code', 'ai coding agent guardrails', 'agentic workflow low-code',
];
// What the harness already has (feature index). A candidate is "new" when its text mentions topics not listed here.
export const KNOWN_FEATURES = ['traceability', 'acceptance', 'gate', 'lane', 'parallel', 'orchestrat', 'skill', 'hook', 'eval', 'lint', 'learning', 'proposal', 'version'];
export const CANDIDATE_TOPICS = ['guardrail', 'rollback', 'snapshot', 'sandbox', 'permission', 'memory', 'context pack', 'router', 'planner', 'reviewer', 'self-heal', 'regression', 'benchmark', 'mutation test', 'spec', 'contract'];

const jread = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const jwrite = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };

export class LearnStore {
  constructor(dir) { this.dir = dir; this.seenFile = path.join(dir, 'seen.json'); this.logFile = path.join(dir, 'log.jsonl'); this.propDir = path.join(dir, 'proposals'); }
  seen() { return jread(this.seenFile, {}); }
  saveSeen(s) { jwrite(this.seenFile, s); }
  log(entry) { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(this.logFile, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n'); }
  proposals() {
    try { return fs.readdirSync(this.propDir).filter(f => f.endsWith('.json')).map(f => jread(path.join(this.propDir, f), null)).filter(Boolean).sort((a, b) => a.created.localeCompare(b.created)); } catch { return []; }
  }
  saveProposal(p) { jwrite(path.join(this.propDir, `${p.id}.json`), p); }
  setStatus(id, status, note = '') {
    const p = this.proposals().find(x => x.id === id); if (!p) throw new Error(`Unknown proposal ${id}`);
    if (!['approved', 'skipped'].includes(status)) throw new Error('Status must be approved or skipped.');
    if (p.status !== 'pending') throw new Error(`Proposal ${id} is already ${p.status}.`);
    Object.assign(p, { status, decidedAt: new Date().toISOString(), note }); this.saveProposal(p); this.log({ event: status, id, repo: p.repo }); return p;
  }
}

/** Score a candidate: topics the harness does not have yet, weighted by activity. Pure and tested. */
export function scoreCandidate(text, stars = 0) {
  const t = String(text || '').toLowerCase();
  const topics = CANDIDATE_TOPICS.filter(x => t.includes(x));
  const known = KNOWN_FEATURES.filter(x => t.includes(x)).length;
  const score = topics.length * 10 + Math.min(20, Math.round(Math.log10(1 + stars) * 6)) - (known > 6 ? 5 : 0);
  return { score, topics };
}

async function gh(url, token, fetchFn) {
  const r = await fetchFn(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MxTox-learn', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (r.status === 403 || r.status === 429) { const e = new Error(`GitHub rate limit (HTTP ${r.status}). Add a GitHub token in Settings.`); e.rateLimited = true; throw e; }
  if (!r.ok) throw new Error(`GitHub HTTP ${r.status} for ${url}`);
  return r;
}

/**
 * One learning run. budgetTokens caps the text read (about 4 characters per token). Repos whose pushed_at did not change
 * since the last run are skipped without reading anything. Stops when no new candidates remain or the budget is used.
 */
export async function learn({ store, token = '', queries = DEFAULT_QUERIES, budgetTokens = 40000, maxProposals = 5, minScore = 20, fetchFn = fetch, ownRepos = ['qntbkk/MxTox'] }) {
  const seen = store.seen(); const out = { searched: 0, skippedUnchanged: 0, read: 0, proposals: [], tokensUsed: 0, stopped: 'no-more-new' };
  let budget = budgetTokens;
  try {
    for (const q of queries) {
      const res = await (await gh(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=updated&per_page=10`, token, fetchFn)).json();
      out.searched++;
      for (const repo of res.items || []) {
        if (ownRepos.includes(repo.full_name)) continue;
        const prev = seen[repo.full_name];
        if (prev && prev.pushedAt === repo.pushed_at) { out.skippedUnchanged++; continue; }
        if (budget <= 0) { out.stopped = 'budget'; break; }
        let readme = '';
        try { readme = await (await gh(`https://api.github.com/repos/${repo.full_name}/readme`, token, (u, o) => fetchFn(u, { ...o, headers: { ...o.headers, Accept: 'application/vnd.github.raw+json' } }))).text(); } catch (e) { if (e.rateLimited) throw e; }
        readme = readme.slice(0, 12000);
        const cost = Math.ceil(readme.length / 4); budget -= cost; out.tokensUsed += cost; out.read++;
        const { score, topics } = scoreCandidate(`${repo.description || ''} ${(repo.topics || []).join(' ')} ${readme}`, repo.stargazers_count);
        seen[repo.full_name] = { pushedAt: repo.pushed_at, checkedAt: new Date().toISOString(), score, verdict: score >= minScore ? 'proposed' : 'not-useful' };
        store.log({ event: 'read', repo: repo.full_name, score, topics, tokens: cost });
        if (score >= minScore && out.proposals.length < maxProposals) {
          const p = { id: `P-${Date.now().toString(36)}-${out.proposals.length}`, created: new Date().toISOString(), status: 'pending', repo: repo.full_name, url: repo.html_url, score, topics,
            summary: `${repo.description || '(no description)'} | stars ${repo.stargazers_count} | topics not yet in MxTox: ${topics.join(', ') || 'none'}`,
            excerpt: readme.slice(0, 1500), plan: 'On approval an agent compares the repo with MxTox, implements the useful part on a branch, bumps the version and merges to main.' };
          store.saveProposal(p); out.proposals.push(p.id);
        }
      }
      if (out.stopped === 'budget') break;
    }
  } catch (e) { out.stopped = e.rateLimited ? 'rate-limit' : 'error'; out.error = e.message; }
  store.saveSeen(seen); store.log({ event: 'run', ...out, proposals: out.proposals.length });
  return out;
}
