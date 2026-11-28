'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { IxApplication, IxApplicationHeader, IxButton, IxContent, IxMenu, IxMenuItem } from '@siemens/ix-react';
import { iconHome, iconList, iconBulb } from '@siemens/ix-icons/icons';
import type { TaskSummary } from '@/lib/types';

type Schema = 'dark' | 'light';

export default function Shell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [schema, setSchema] = useState<Schema>('dark');
  const [tasks, setTasks] = useState<TaskSummary[]>([]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('aiagent-schema');
      if (saved === 'light' || saved === 'dark') setSchema(saved);
    } catch { /* storage blocked */ }
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-ix-color-schema', schema);
    try { localStorage.setItem('aiagent-schema', schema); } catch { /* storage blocked */ }
  }, [schema]);

  useEffect(() => {
    let alive = true;
    const load = () => fetch('/api/tasks', { cache: 'no-store' }).then((r) => r.json()).then((d) => alive && setTasks(d.tasks || [])).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const go = (href: string) => (e?: Event | React.MouseEvent) => { e?.preventDefault?.(); router.push(href); };

  return (
    <IxApplication theme="classic" colorSchema={schema}>
      <IxApplicationHeader name="AIAgent Console" nameSuffix="local">
        <IxButton variant="subtle-tertiary" icon={iconBulb} onClick={() => setSchema(schema === 'dark' ? 'light' : 'dark')}
          aria-label="Switch light or dark mode">
          {schema === 'dark' ? 'Light' : 'Dark'}
        </IxButton>
      </IxApplicationHeader>
      <IxMenu>
        <IxMenuItem home icon={iconHome} active={pathname === '/'} onClick={go('/')}>Dashboard</IxMenuItem>
        {tasks.map((t) => (
          <IxMenuItem key={t.id} icon={iconList} active={pathname === `/tasks/${encodeURIComponent(t.id)}`}
            notifications={t.phase === 'waiting' ? 1 : undefined} onClick={go(`/tasks/${encodeURIComponent(t.id)}`)}>
            {t.name}
          </IxMenuItem>
        ))}
      </IxMenu>
      <IxContent>{children}</IxContent>
    </IxApplication>
  );
}
