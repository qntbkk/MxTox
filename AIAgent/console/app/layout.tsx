import type { Metadata } from 'next';
import '@siemens/ix/dist/siemens-ix/siemens-ix.css';
import './globals.css';
import Shell from '@/components/Shell';

export const metadata: Metadata = {
  title: 'AIAgent Console',
  description: 'Run, answer and review AIAgent tasks on this PC',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-ix-theme="classic" data-ix-color-schema="dark" suppressHydrationWarning>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
