import type { ReactNode } from 'react';
import { Lockup } from '@/brand';

/** What somebody without a session sees: the brand, and one form. */
export function Gate({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="gate">
      <div className="gate-brand">
        <Lockup />
      </div>
      <main className="gate-form stack">
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  );
}
