// Upstream watch (the "toolkit update service"). Learning sources are listed in harness/sources.json. A run asks GitHub
// for the newest commit of each source and compares it with the last one read. When it changed, it lists the changed
// files (names, no content) and writes a PENDING proposal for the operator. Nothing is copied from an upstream repo:
// an approved proposal means "an agent reads the changes and writes MxTox's own improvement" (licence-safe).
import fs from 'node:fs';
import path from 'node:path';

export const SOURCES = [
  { id: 'mxcli-project-toolkit', repo: 'MendixMau/mxcli-project-toolkit', branch: 'main', why: 'Mendix agent method: gates, lint rules, subagents, skills.', licence: 'none published: ideas only, write from scratch' },
  { id: 'mxcli', repo: 'mendixlabs/mxcli', branch: 'main', why: 'The model tool itself: new commands and lint rules MxTox can use.', licence: 'open source (see LICENSE in the repo)' },
  { id: 'voltagent-subagents', repo: 'VoltAgent/awesome-claude-code-subagents', branch: 'main', why: 'Reviewer and QA subagent prompts (quality-security category).', licence: 'MIT: ideas may be adopted in our own words, keep the notice in NOTICE.md' },
  { id: 'wshobson-agents', repo: 'wshobson/agents', branch: 'main', why: 'Plugin-based agents and review skills.', licence: 'MIT: ideas may be adopted in our own words, keep the notice in NOTICE.md' },
];
const jread = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

/** store: LearnStore. Returns {checked, changed, proposals[], errors[]}. */
export async function watchSources({ store, token = '', sources = SOURCES, fetchFn = fetch, maxFiles = 60 }) {
  const stateFile = path.join(store.dir, 'watch.json'); const state = jread(stateFile, {}); const out = { checked: 0, changed: 0, proposals: [], errors: [] };
  const H = { Accept: 'application/vnd.github+json', 'User-Agent': 'MxTox-watch', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  for (const s of sources) {
    try {
      const r = await fetchFn(`https://api.github.com/repos/${s.repo}/commits/${s.branch}`, { headers: H });
      if (!r.ok) throw new Error(`GitHub HTTP ${r.status}`);
      const head = (await r.json()).sha; out.checked++;
      const prev = state[s.id]?.sha;
      if (prev === head) continue;
      let files = [], commits = 0;
      if (prev) {
        const c = await fetchFn(`https://api.github.com/repos/${s.repo}/compare/${prev}...${head}`, { headers: H });
        if (c.ok) { const j = await c.json(); commits = j.total_commits || 0; files = (j.files || []).map(f => f.filename).slice(0, maxFiles); }
      }
      state[s.id] = { sha: head, checkedAt: new Date().toISOString() }; out.changed++;
      if (prev) {
        const p = { id: `W-${s.id}-${head.slice(0, 7)}`, created: new Date().toISOString(), status: 'pending', repo: s.repo, url: `https://github.com/${s.repo}/compare/${prev.slice(0, 7)}...${head.slice(0, 7)}`, score: 50, topics: ['upstream-change'],
          summary: `${s.id}: ${commits} new commit(s), ${files.length} file(s) changed. ${s.why} Licence: ${s.licence}.`, excerpt: files.join('\n'), plan: 'On approval an agent reads the changed files, picks what is valuable and implements MxTox\'s own, better version (no copying), bumps the version and merges to main.' };
        store.saveProposal(p); out.proposals.push(p.id); store.log({ event: 'watch-change', source: s.id, commits, files: files.length });
      } else store.log({ event: 'watch-baseline', source: s.id, sha: head });
    } catch (e) { out.errors.push(`${s.id}: ${e.message}`); }
  }
  fs.mkdirSync(store.dir, { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
  return out;
}
