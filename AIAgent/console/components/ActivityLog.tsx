'use client';

import { useEffect, useRef, useState } from 'react';
import type { LogChunk } from '@/lib/types';

const MAX = 200_000;

/** Live tail of .agent\console.log (what the PowerShell window would show). */
export default function ActivityLog({ taskId, active }: { taskId: string; active: boolean }) {
  const [text, setText] = useState('');
  const offset = useRef(-1);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    offset.current = -1;
    setText('');
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/log?offset=${offset.current}`, { cache: 'no-store' });
        const c: LogChunk = await r.json();
        if (!alive) return;
        if (c.offset < offset.current) { offset.current = -1; return; }   // log was truncated
        offset.current = c.offset;
        if (c.text) setText((t) => (t + c.text).slice(-MAX));
      } catch { /* server restarting */ }
    };
    load();
    const t = setInterval(load, active ? 1500 : 5000);
    return () => { alive = false; clearInterval(t); };
  }, [taskId, active]);

  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [text]);

  const lines = text.split('\n');
  return (
    <div className="log" ref={box} data-testid="activity-log"
      onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
      {text ? lines.map((l, i) => (
        <div key={i} className={
          /^\s*> /.test(l) ? 'l-tool' : /^=====|^=== /.test(l) ? 'l-head' : /PASS|approved|Answer received|Sent the/.test(l) ? 'l-ok'
            : /paused|WARNING|FAIL|Error|ERROR|failed/.test(l) ? 'l-warn' : ''}>{l || ' '}</div>
      )) : <span className="muted">No activity from the console yet. Runs started from the console show here live (runs started in a PowerShell window show in that window).</span>}
    </div>
  );
}
