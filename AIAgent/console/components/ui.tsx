'use client';

import { IxPill } from '@siemens/ix-react';
import type { Stage, TaskPhase } from '@/lib/types';

export const MAIN_STAGES = ['P', 'B', 'V', 'U', 'G'];
export const STAGE_LABEL: Record<string, string> = { P: 'Plan', B: 'Build', V: 'Verify', U: 'UI test', G: 'Release' };

export function PhasePill({ phase, text }: { phase: TaskPhase; text: string }) {
  const variant: Record<TaskPhase, 'alarm' | 'warning' | 'info' | 'success' | 'neutral' | 'primary'> = {
    waiting: 'warning', working: 'primary', paused: 'info', released: 'success', closed: 'neutral', not_started: 'neutral', stopped: 'info',
  };
  return <IxPill variant={variant[phase]} outline={phase === 'not_started'}>{text}</IxPill>;
}

export function stageClass(s?: Stage): string {
  if (!s) return '';
  if (s.status === 'approved') return 'done';
  if (s.status === 'running') return 'active';
  if (['review', 'needs_input', 'paused'].includes(s.status)) return 'attention';
  return '';
}

export function StageDots({ stages }: { stages: Stage[] }) {
  return (
    <div className="stage-dots" aria-label="Stages">
      {MAIN_STAGES.map((id) => {
        const s = stages.find((x) => x.id === id);
        return <span key={id} className={`stage-dot ${stageClass(s)}`} title={`${s?.name || id}: ${s?.status || 'not started'}`}>{id}</span>;
      })}
    </div>
  );
}

export function Budget({ spent, budget }: { spent: number; budget: number }) {
  const pct = budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : 0;
  return (
    <div className="stack" style={{ gap: '0.25rem' }}>
      <div className="row-between small"><span className="muted">Cost</span><span>EUR {spent.toFixed(2)} of {budget.toFixed(0)}</span></div>
      <div className={`budget ${pct >= 80 ? 'high' : ''}`}><div style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

export function timeAgo(iso: string): string {
  if (!iso) return '';
  const d = Date.parse(iso);
  if (Number.isNaN(d)) return iso;
  const s = Math.max(0, Math.round((Date.now() - d) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(d).toLocaleString();
}

export async function post(url: string, body: unknown): Promise<{ ok: boolean; message: string }> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return await r.json();
  } catch (e) {
    return { ok: false, message: String(e) };
  }
}
