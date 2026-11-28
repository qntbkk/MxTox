'use client';

import { useEffect, useState } from 'react';
import { IxButton, IxMessageBar, IxTypography } from '@siemens/ix-react';
import { iconCheck, iconPen, iconStop, iconRefresh, iconPlay, iconClock, iconBook, iconImage } from '@siemens/ix-icons/icons';
import type { Ask } from '@/lib/types';
import { post } from './ui';

/** Renders what the agent is waiting for and sends the same reply texts as LINE. */
export default function AskPanel({ taskId, ask, onSent }: { taskId: string; ask: Ask; onSent: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [answers, setAnswers] = useState<string[]>([]);
  const [comments, setComments] = useState<Record<number, string>>({});
  const [feedback, setFeedback] = useState('');
  const [fix, setFix] = useState('');
  const [change, setChange] = useState('');
  const [budget, setBudget] = useState('');
  const [zoom, setZoom] = useState<string | null>(null);

  useEffect(() => { setAnswers([]); setComments({}); setFeedback(''); setFix(''); setChange(''); setMsg(''); }, [ask.id]);

  const file = (p: string) => `/api/tasks/${encodeURIComponent(taskId)}/file?path=${encodeURIComponent(p)}`;
  const send = async (text: string, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setMsg('');
    const r = await post(`/api/tasks/${encodeURIComponent(taskId)}/answer`, { askId: ask.id, text });
    setBusy(false);
    if (!r.ok) setMsg(r.message); else onSent();
  };

  const title: Record<string, string> = {
    questions: 'The agent has questions', review: `Review: ${stageName(ask.stage)}`, 'ui-review': 'Review the UI screenshots',
    release: 'Approve the release', pause: 'The run is paused', 'stage-paused': 'The stage is paused', hold: 'Released: test it, then tell the agent',
    text: 'The agent is waiting for your reply',
  };

  const Screens = () => (
    <div className="gallery">
      {ask.screens.map((s, i) => (
        <div className="shot" key={s.path}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={file(s.path)} alt={s.title} onClick={() => setZoom(file(s.path))} />
          <div className="shot-title">{i + 1}. {s.title}</div>
          <textarea className="plain" style={{ minHeight: '3.5rem' }} placeholder={`Change for screenshot ${i + 1} (optional)`}
            aria-label={`Comment on screenshot ${i + 1}`} value={comments[i + 1] || ''}
            onChange={(e) => setComments({ ...comments, [i + 1]: e.target.value })} />
        </div>
      ))}
    </div>
  );
  const commentText = () => Object.entries(comments).filter(([, v]) => v.trim()).map(([n, v]) => `${n} ${v.trim().replace(/\s*\n\s*/g, ' ')}`).join('\n');

  return (
    <div className="panel attention stack" data-testid="ask-panel" data-kind={ask.kind}>
      <div className="row-between">
        <IxTypography format="h3">{title[ask.kind] || title.text}</IxTypography>
        <span className="small muted">Also answerable in LINE and at the PC; the first answer counts.</span>
      </div>
      {ask.error && <IxMessageBar type="warning" persistent>{ask.error}</IxMessageBar>}
      {msg && <IxMessageBar type="alarm" persistent>{msg}</IxMessageBar>}

      {ask.kind === 'questions' && (
        <div className="stack">
          {ask.summary && <div className="muted">{ask.summary}</div>}
          {ask.questions.map((q, i) => (
            <label className="question" key={i}>
              <span><b>Q{i + 1}.</b> {q}</span>
              <textarea className="plain" aria-label={`Answer to question ${i + 1}`} value={answers[i] || ''}
                onChange={(e) => { const a = [...answers]; a[i] = e.target.value; setAnswers(a); }} />
            </label>
          ))}
          <div className="row">
            <IxButton icon={iconCheck} loading={busy} disabled={!answers.some((a) => a?.trim())}
              onClick={() => send(ask.questions.map((_, i) => `Q${i + 1} ${(answers[i] || '(no answer)').trim().replace(/\s*\n\s*/g, ' ')}`).join('\n'))}>
              Send answers
            </IxButton>
            <IxButton variant="subtle-primary" icon={iconClock} disabled={busy} onClick={() => send('stop')}>Answer later</IxButton>
          </div>
        </div>
      )}

      {(ask.kind === 'review' || ask.kind === 'stage-paused') && (
        <div className="stack">
          <div className="summary-box">{ask.summary || ask.text}</div>
          <textarea className="plain" placeholder={ask.kind === 'review' ? 'What should change? (only for feedback)' : 'Instructions for the agent (optional)'}
            aria-label="Feedback" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
          <div className="row">
            {ask.kind === 'review'
              ? <IxButton icon={iconCheck} loading={busy} onClick={() => send('approve')}>Approve</IxButton>
              : <IxButton icon={iconPlay} loading={busy} onClick={() => send('continue')}>Continue</IxButton>}
            <IxButton variant="secondary" icon={iconPen} disabled={busy || !feedback.trim()} onClick={() => send(`feedback ${feedback.trim()}`)}>Send feedback</IxButton>
            <IxButton variant="subtle-primary" icon={iconStop} disabled={busy} onClick={() => send('stop')}>Stop for now</IxButton>
          </div>
        </div>
      )}

      {(ask.kind === 'ui-review' || ask.kind === 'release') && (
        <div className="stack">
          <div className="summary-box">{ask.summary}</div>
          {ask.screens.length ? <Screens /> : <div className="muted"><IxTypography>No screenshots were captured.</IxTypography></div>}
          <div className="row">
            <IxButton icon={iconCheck} loading={busy} onClick={() => send('approve')}>{ask.kind === 'release' ? 'Approve release' : 'Approve design'}</IxButton>
            <IxButton variant="secondary" icon={iconImage} disabled={busy || !commentText()} onClick={() => send(commentText())}>Send screenshot comments</IxButton>
            <IxButton variant="subtle-primary" icon={iconStop} disabled={busy} onClick={() => send('stop')}>Stop for now</IxButton>
          </div>
          <textarea className="plain" placeholder="General feedback (not tied to one screenshot)" aria-label="General feedback"
            value={feedback} onChange={(e) => setFeedback(e.target.value)} />
          <div><IxButton variant="secondary" icon={iconPen} disabled={busy || !feedback.trim()} onClick={() => send(`feedback ${feedback.trim()}`)}>Send general feedback</IxButton></div>
        </div>
      )}

      {ask.kind === 'pause' && (
        <div className="stack">
          <div className="summary-box">{ask.summary || ask.text}</div>
          <div className="row">
            <IxButton icon={iconPlay} loading={busy} onClick={() => send('continue')}>Continue</IxButton>
            <IxButton variant="secondary" icon={iconClock} disabled={busy} onClick={() => send('wait 15')}>Wait 15 min, then retry</IxButton>
            <input className="plain" inputMode="decimal" placeholder="EUR" aria-label="New total budget in EUR" value={budget} onChange={(e) => setBudget(e.target.value)} />
            <IxButton variant="secondary" disabled={busy || !/^\d+([.,]\d+)?$/.test(budget)} onClick={() => send(`budget ${budget.replace(',', '.')}`)}>Set total budget</IxButton>
            <IxButton variant="subtle-primary" icon={iconStop} disabled={busy} onClick={() => send('stop')}>Leave paused</IxButton>
          </div>
        </div>
      )}

      {ask.kind === 'hold' && (
        <div className="stack">
          <div className="summary-box">{ask.summary || ask.text}</div>
          <label className="question"><b>Found a problem?</b>
            <textarea className="plain" placeholder="Steps, what you expected, what happened (exact error text)" aria-label="Problem to fix"
              value={fix} onChange={(e) => setFix(e.target.value)} /></label>
          <div><IxButton variant="secondary" icon={iconPen} disabled={busy || !fix.trim()} onClick={() => send(`fix ${fix.trim()}`)}>Report problem (defect round)</IxButton></div>
          <label className="question"><b>Want a change?</b>
            <textarea className="plain" placeholder="What should be added or changed" aria-label="Change request"
              value={change} onChange={(e) => setChange(e.target.value)} /></label>
          <div><IxButton variant="secondary" icon={iconPen} disabled={busy || !change.trim()} onClick={() => send(`change ${change.trim()}`)}>Request change</IxButton></div>
          <div className="row">
            <IxButton variant="secondary" icon={iconRefresh} disabled={busy} onClick={() => send('ui')}>Re-test UI screenshots</IxButton>
            <IxButton variant="secondary" icon={iconBook} disabled={busy} onClick={() => send('guide')}>Re-run guide + final test</IxButton>
            <IxButton variant="subtle-primary" icon={iconClock} disabled={busy} onClick={() => send('stop')}>Answer later</IxButton>
            <IxButton icon={iconCheck} loading={busy} onClick={() => send('done', 'Close the task? You can reopen it later with "Wait for feedback".')}>Done: close the task</IxButton>
          </div>
        </div>
      )}

      {ask.kind === 'text' && (
        <div className="stack">
          <div className="summary-box">{ask.text}</div>
          <div className="small muted">{ask.hint}</div>
          <textarea className="plain" aria-label="Reply" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
          <div><IxButton icon={iconCheck} loading={busy} disabled={!feedback.trim()} onClick={() => send(feedback.trim())}>Send</IxButton></div>
        </div>
      )}

      {zoom && (
        // eslint-disable-next-line @next/next/no-img-element
        <div className="lightbox" onClick={() => setZoom(null)} role="dialog" aria-label="Screenshot"><img src={zoom} alt="Screenshot" /></div>
      )}
    </div>
  );
}

function stageName(id: string): string {
  return ({ P: 'Plan', B: 'Build', V: 'Verify', U: 'UI test', G: 'Release' } as Record<string, string>)[id] || (id ? `stage ${id}` : 'stage');
}
