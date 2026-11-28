'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { IxCard, IxCardContent, IxChip, IxContentHeader, IxEmptyState, IxKpi, IxTypography } from '@siemens/ix-react';
import { iconList } from '@siemens/ix-icons/icons';
import type { TaskSummary } from '@/lib/types';
import { Budget, PhasePill, StageDots, timeAgo } from '@/components/ui';

export default function Dashboard() {
  const router = useRouter();
  const [tasks, setTasks] = useState<TaskSummary[] | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => fetch('/api/tasks', { cache: 'no-store' }).then((r) => r.json()).then((d) => alive && setTasks(d.tasks || [])).catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const list = tasks || [];
  const waiting = list.filter((t) => t.phase === 'waiting');
  const order: Record<string, number> = { waiting: 0, working: 1, paused: 2, stopped: 3, not_started: 4, released: 5, closed: 6 };
  const sorted = [...list].sort((a, b) => (order[a.phase] - order[b.phase]) || b.updated.localeCompare(a.updated));

  return (
    <div className="page">
      <IxContentHeader headerTitle="Tasks" headerSubtitle="Every task folder on this PC. Open one to run it, answer the agent and review the results." />

      <div className="kpis">
        <IxKpi label="Waiting for you" value={waiting.length} state={waiting.length ? 'warning' : 'neutral'} />
        <IxKpi label="Working" value={list.filter((t) => t.phase === 'working').length} />
        <IxKpi label="Released / closed" value={list.filter((t) => t.phase === 'released' || t.phase === 'closed').length} />
        <IxKpi label="Spent" value={list.reduce((a, t) => a + t.spentEur, 0).toFixed(2)} unit="EUR" />
      </div>

      {tasks && !list.length && (
        <IxEmptyState icon={iconList} header="No task folders yet"
          subHeader="Create one in PowerShell: .\New-Task.ps1 -Name MyTask -Domain webapp (creating tasks here comes in phase 2)." />
      )}

      <div className="cards">
        {sorted.map((t) => (
          <IxCard key={t.id} className="task-card" variant={t.phase === 'waiting' ? 'warning' : 'outline'} tabIndex={0} role="link"
            aria-label={`Open task ${t.name}`} data-testid={`task-card-${t.id}`}
            onClick={() => router.push(`/tasks/${encodeURIComponent(t.id)}`)}
            onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter') router.push(`/tasks/${encodeURIComponent(t.id)}`); }}>
            <IxCardContent>
              <div className="stack" style={{ width: '100%' }}>
                <div className="row-between">
                  <IxTypography format="h4">{t.name}</IxTypography>
                  <IxChip outline>{t.domain}</IxChip>
                </div>
                <div className="row-between">
                  <PhasePill phase={t.phase} text={t.phaseText} />
                  <StageDots stages={t.stages} />
                </div>
                <Budget spent={t.spentEur} budget={t.budgetEur} />
                <div className="small muted">{t.updated ? `Updated ${timeAgo(t.updated)}` : 'Not started yet'}</div>
              </div>
            </IxCardContent>
          </IxCard>
        ))}
      </div>
    </div>
  );
}
