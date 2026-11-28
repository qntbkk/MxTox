'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  IxButton, IxChip, IxContentHeader, IxEmptyState, IxMessageBar, IxSpinner, IxTypography, IxWorkflowStep, IxWorkflowSteps,
} from '@siemens/ix-react';
import { iconPlay, iconStop, iconHourglass, iconSuccess, iconOpenExternal } from '@siemens/ix-icons/icons';
import type { Stage, TaskDetail } from '@/lib/types';
import AskPanel from '@/components/AskPanel';
import ActivityLog from '@/components/ActivityLog';
import { Budget, MAIN_STAGES, PhasePill, STAGE_LABEL, post, timeAgo } from '@/components/ui';

function stepStatus(s?: Stage): 'open' | 'success' | 'done' | 'warning' | 'error' {
  if (!s) return 'open';
  if (s.status === 'approved') return 'done';
  if (['review', 'needs_input'].includes(s.status)) return 'warning';
  if (s.status === 'paused') return 'error';
  return 'open';
}

export default function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [t, setT] = useState<TaskDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [notice, setNotice] = useState<{ type: 'info' | 'alarm' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/tasks/${encodeURIComponent(id)}`, { cache: 'no-store' });
      if (r.status === 404) { setMissing(true); return; }
      setT(await r.json());
    } catch { /* server restarting */ }
  }, [id]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (action: 'run' | 'hold' | 'stop') => {
    if (action === 'stop' && !window.confirm('Stop the agent now? Completed work stays; Run continues where it stopped.')) return;
    setBusy(true);
    const r = await post(`/api/tasks/${encodeURIComponent(id)}/${action === 'stop' ? 'stop' : 'run'}`, { action });
    setBusy(false);
    setNotice({ type: r.ok ? 'success' : 'alarm', text: r.message });
    load();
  };

  if (missing) return <IxEmptyState header="Task not found" subHeader={`No task folder named ${id}.`} action="Back to the dashboard" onActionClick={() => router.push('/')} />;
  if (!t) return <div className="page row"><IxSpinner size="small" /><span className="muted">Loading the task…</span></div>;

  const file = (p: string) => `/api/tasks/${encodeURIComponent(id)}/file?path=${encodeURIComponent(p)}`;
  const main = MAIN_STAGES.map((sid) => t.stages.find((s) => s.id === sid));
  const rounds = t.stages.filter((s) => !MAIN_STAGES.includes(s.id));
  const current = t.stages.find((s) => s.status === 'running') || t.stages.find((s) => ['review', 'needs_input', 'paused'].includes(s.status));
  const runLabel = t.phase === 'not_started' ? 'Run' : 'Run / continue';

  return (
    <div className="page" data-testid="task-page">
      <IxContentHeader hasBackButton headerTitle={t.name} headerSubtitle={t.path} onBackButtonClick={() => router.push('/')} />

      <div className="row-between">
        <div className="row">
          <PhasePill phase={t.phase} text={t.phaseText} />
          <IxChip outline>{t.domain}</IxChip>
          {t.updated && <span className="small muted">Updated {timeAgo(t.updated)}</span>}
        </div>
        <div className="row">
          <IxButton icon={iconPlay} loading={busy} disabled={t.running} onClick={() => act('run')} data-testid="btn-run">{runLabel}</IxButton>
          <IxButton variant="secondary" icon={iconHourglass} disabled={t.running || busy} onClick={() => act('hold')} data-testid="btn-hold">Wait for my feedback</IxButton>
          <IxButton variant="danger-primary" icon={iconStop} disabled={!t.running || busy} onClick={() => act('stop')} data-testid="btn-stop">Stop</IxButton>
        </div>
      </div>
      {notice && <IxMessageBar type={notice.type} onClosedChange={() => setNotice(null)}>{notice.text}</IxMessageBar>}

      <div className="panel">
        <IxWorkflowSteps>
          {main.map((s, i) => (
            <IxWorkflowStep key={MAIN_STAGES[i]} status={stepStatus(s)} selected={!!s && current?.id === s.id}
              position={i === 0 ? 'first' : i === main.length - 1 ? 'last' : 'undefined'}>
              {MAIN_STAGES[i]} · {s?.name || STAGE_LABEL[MAIN_STAGES[i]]}{s && s.costEur > 0 ? ` · EUR ${s.costEur.toFixed(2)}` : ''}
            </IxWorkflowStep>
          ))}
        </IxWorkflowSteps>
        {rounds.length > 0 && (
          <div className="row" style={{ marginTop: '0.75rem' }}>
            <span className="small muted">Rounds:</span>
            {rounds.map((r) => <IxChip key={r.id} variant={r.status === 'approved' ? 'success' : 'warning'} outline>{r.id} {r.status}</IxChip>)}
          </div>
        )}
        {current?.summary && <div className="small muted pre" style={{ marginTop: '0.75rem' }}>{current.id}: {current.summary}</div>}
      </div>

      <div className="workspace">
        <div className="stack">
          {t.ask ? (
            <AskPanel taskId={id} ask={t.ask} onSent={() => { setNotice({ type: 'success', text: 'Answer sent. The agent continues.' }); load(); }} />
          ) : (
            <div className="panel" data-testid="no-ask">
              <IxEmptyState layout="compact" icon={t.running ? iconHourglass : iconSuccess}
                header={t.running ? 'Nothing needs you right now' : 'The agent is not running'}
                subHeader={t.running ? 'The agent is working. Questions, reviews and the release will appear here.' :
                  t.phase === 'released' || t.phase === 'closed' ? 'Press "Wait for my feedback" to report a problem, request a change or close the task.' :
                  'Press Run to start or continue. It continues exactly where it stopped.'} />
            </div>
          )}

          <div className="panel deliverables">
            <div className="panel-title"><IxTypography format="h4">Deliverables</IxTypography></div>
            <ul>
              {t.deliverables.map((d) => (
                <li key={d.path}>
                  <span className={d.exists ? '' : 'muted'}>{d.exists ? '●' : '○'}</span>
                  {d.exists && d.kind !== 'script'
                    ? <a href={file(d.path)} target="_blank" rel="noreferrer">{d.label} <span className="small muted">{d.path}</span></a>
                    : <span className={d.exists ? '' : 'muted'}>{d.label} <span className="small muted">{d.path}{d.exists ? '' : ' (not yet)'}</span></span>}
                </li>
              ))}
            </ul>
            {t.deliverables.find((d) => d.path === 'START.ps1')?.exists && (
              <div className="small muted" style={{ marginTop: '0.5rem' }}>Start the product in PowerShell: <code>cd {t.path}; .\START.ps1</code></div>
            )}
          </div>

          {(t.releaseScreens.length > 0 || t.approvedScreens.length > 0) && !t.ask?.screens.length && (
            <div className="panel">
              <div className="panel-title"><IxTypography format="h4">{t.releaseScreens.length ? 'Release screenshots' : 'Approved UI screenshots'}</IxTypography></div>
              <div className="gallery">
                {(t.releaseScreens.length ? t.releaseScreens : t.approvedScreens).map((s, i) => (
                  <div className="shot" key={s.path}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={file(s.path)} alt={s.title} onClick={() => setZoom(file(s.path))} />
                    <div className="shot-title">{i + 1}. {s.title}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="panel">
            <div className="panel-title row-between">
              <IxTypography format="h4">Live activity</IxTypography>
              <span className="small muted">{t.running ? `running: ${t.runningAction}` : 'idle'}</span>
            </div>
            <ActivityLog taskId={id} active={t.running} />
          </div>
          <div className="panel">
            <div className="panel-title"><IxTypography format="h4">Messages</IxTypography></div>
            <div className="events">
              {t.events.length ? t.events.map((e, i) => (
                <div className="event" key={i}><div className="small muted">{timeAgo(e.t)}</div><div className="pre small">{e.text.replace(/\n*Reply: [^\n]*$/, '')}</div></div>
              )) : <span className="muted small">Messages sent to you (also in LINE) appear here.</span>}
            </div>
          </div>
          {t.taskText && (
            <div className="panel">
              <div className="panel-title row-between"><IxTypography format="h4">Task</IxTypography>
                <a href={file('task/00-TASK.md')} target="_blank" rel="noreferrer" className="small"><IxButton variant="subtle-tertiary" icon={iconOpenExternal}>Open</IxButton></a></div>
              <div className="small pre muted" style={{ maxHeight: '12rem', overflow: 'auto' }}><IxTypography><span className="pre">{t.taskText.slice(0, 1500)}</span></IxTypography></div>
            </div>
          )}
        </div>
      </div>
      {zoom && (
        // eslint-disable-next-line @next/next/no-img-element
        <div className="lightbox" onClick={() => setZoom(null)} role="dialog" aria-label="Screenshot"><img src={zoom} alt="Screenshot" /></div>
      )}
    </div>
  );
}
