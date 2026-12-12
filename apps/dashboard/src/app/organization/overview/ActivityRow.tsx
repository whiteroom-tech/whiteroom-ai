'use client';

import Link from 'next/link';
import { ACTION_LABELS } from '@/components/organization/OrgPanels';
import { tabHref } from '@/lib/org-console';
import type { OrgWindow } from '@/lib/org-window';
import type { OrgAuditEntry } from '@/lib/organizations';

/** Recent membership activity as one closed row (spec §3.2.8); the full log is on People. */
// In the viewer's time zone once mounted (`local`); UTC before, so the server's render matches.
const when = (iso: string, local: boolean) => local
  ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : `${new Date(iso).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

export function ActivityRow({ audit, windowDays, local }: { audit: OrgAuditEntry[]; windowDays: OrgWindow; local: boolean }) {
  const latest = audit.slice(0, 5);
  return (
    <details style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 14 }}>
      <summary style={{ cursor: 'pointer', padding: '14px 18px', fontSize: 'var(--fs-md)', fontWeight: 600, minHeight: 52, display: 'flex', alignItems: 'center', gap: 10 }}>
        Recent membership activity
        <span style={{ fontWeight: 400, color: 'var(--tx2)', fontSize: 'var(--fs-sm)' }}>
          {latest[0] ? `${latest[0].actorEmail ?? 'someone'} ${ACTION_LABELS[latest[0].action] ?? latest[0].action}, ${when(latest[0].createdAt, local)}` : ''}
        </span>
      </summary>
      <div style={{ padding: '0 18px 16px', display: 'grid', gap: 8 }}>
        {latest.map((e) => (
          <div key={e.id} style={{ fontSize: 'var(--fs-sm)', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <span className="wr-org-mono" style={{ color: 'var(--tx3)' }}>{when(e.createdAt, local)}</span>
            <span>{e.actorEmail ?? 'someone'}</span>
            <span style={{ color: 'var(--tx2)' }}>{ACTION_LABELS[e.action] ?? e.action}</span>
            {e.targetEmail && e.targetEmail !== e.actorEmail && <span>{e.targetEmail}</span>}
          </div>
        ))}
        <Link href={tabHref('people', windowDays)} style={{ color: 'var(--brand)', fontSize: 'var(--fs-sm)', fontWeight: 600 }}>All activity on People</Link>
      </div>
    </details>
  );
}
