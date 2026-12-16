'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@whiteroom/ui';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { addReviewer, dropReviewer, fleetsIReview, reviewersView, type ReviewedFleets, type ReviewersView } from '@/lib/reviewer-actions';
import { reviewerIndustryHref } from '@/lib/packs';

type Person = { userId: string; email: string | null; name: string | null };
const label = (p: Person) => (p.name ? `${p.name}${p.email ? ` (${p.email})` : ''}` : p.email ?? p.userId);
const errorLine = (text: string) => <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{text}</p>;

/** The closed row's line: "2 reviewers · You review 1 fleet", "No reviewers yet", or a failed read. */
export function reviewersLine(reviewers: number | null, failed: boolean, reviewed: number): string {
  if (failed) return 'Couldn’t load';
  const parts: string[] = [];
  if (reviewers !== null) parts.push(reviewers === 0 ? 'No reviewers yet' : `${reviewers} ${reviewers === 1 ? 'reviewer' : 'reviewers'}`);
  if (reviewed > 0) parts.push(`You review ${reviewed} ${reviewed === 1 ? 'fleet' : 'fleets'}`);
  return parts.join(' · ');
}

/**
 * Settings › Reviewers (industry checks build spec Rev 10, N7). The owner of
 * the signed-in fleet picks members of their organization who may read its
 * industry checks and reviews and sign off; a reviewer changes no rule, tag
 * or key. Anyone who reviews a fleet sees links to it here. Hidden when
 * neither applies; a read that failed says so. The server checks the owner
 * on every call.
 */
export function ReviewersSection() {
  const auth = useFleetAuth();
  const fleetId = auth.status === 'authenticated' ? auth.fleetId : null;
  const [view, setView] = useState<ReviewersView | null>(null);
  const [reviewing, setReviewing] = useState<ReviewedFleets | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Failed changes so far: each one opens the row, even after it was closed.
  const [failures, setFailures] = useState(0);
  useEffect(() => { if (note) setFailures((n) => n + 1); }, [note]);
  // The fleet on screen now: a reply that lands after a fleet switch is dropped.
  const current = useRef(fleetId);
  current.current = fleetId;

  const load = useCallback(async (fleet: string) => {
    const v = await reviewersView(fleet).catch((): ReviewersView => ({ ok: false, kind: 'failed', error: 'Couldn’t load the reviewers. Try again.' }));
    if (current.current === fleet) setView(v);
  }, []);

  useEffect(() => {
    setView(null);
    setNote(null);
    setPick('');
    if (fleetId) void load(fleetId);
  }, [fleetId, load]);

  useEffect(() => {
    let live = true;
    void fleetsIReview()
      .catch((): ReviewedFleets => ({ ok: false, error: 'Couldn’t load the fleets you review.' }))
      .then((r) => { if (live) setReviewing(r); });
    return () => { live = false; };
  }, []);

  async function change(run: () => Promise<{ ok: boolean; error?: string }>) {
    if (!fleetId || busy) return;
    const fleet = fleetId;
    setBusy(true);
    setNote(null);
    const got = await run().catch(() => ({ ok: false, error: 'Couldn’t save. Try again.' }));
    setBusy(false);
    if (current.current !== fleet) return;
    if (got.ok) { setPick(''); await load(fleet); } else setNote(got.error ?? 'Couldn’t save. Try again.');
  }

  // Only the owner gets a view; anyone else sees just the fleets they review.
  const owner = view?.ok ? view : null;
  const ownerFailed = view && !view.ok && view.kind === 'failed' ? view.error : null;
  const fleets = reviewing?.ok ? reviewing.fleets : [];
  const cut = reviewing?.ok && reviewing.total > reviewing.listed ? reviewing : null;
  const fleetsFailed = reviewing && !reviewing.ok ? reviewing.error : null;
  if (!owner && !ownerFailed && fleets.length === 0 && !fleetsFailed) return null;

  return (
    <SettingsCard id="reviewers" anchor title="Reviewers" row={{ note: reviewersLine(owner?.reviewers.length ?? null, !!ownerFailed || !!fleetsFailed, reviewing?.ok ? reviewing.total : 0), warn: !!ownerFailed || !!fleetsFailed || !!note, attention: [!!ownerFailed, !!fleetsFailed, failures] }} sub={owner || ownerFailed
      ? 'People who can read this fleet’s compliance checks and reviews and sign off. They can’t change rules, tags or keys.'
      : 'Fleets whose compliance checks and reviews you can read and sign off.'}>
      <div style={{ display: 'grid', gap: 12 }}>
        {ownerFailed && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            {errorLine(ownerFailed)}
            <Button size={28} onClick={() => { if (fleetId) void load(fleetId); }}>Try again</Button>
          </div>
        )}
        {owner && (
          <>
            {owner.reviewers.length > 0 ? (
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 8 }}>
                {owner.reviewers.map((r) => (
                  <li key={r.userId} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px' }}>
                    <span style={{ fontSize: 'var(--fs-md)' }}>{label(r)}</span>
                    {!r.eligible && <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)' }}>Not in your organization, so no access</span>}
                    <Button size={28} disabled={busy} onClick={() => void change(() => dropReviewer(fleetId!, r.userId))}>Remove</Button>
                  </li>
                ))}
              </ul>
            ) : <p className="wr-agent-cap" style={{ margin: 0 }}>No reviewers yet.</p>}
            {owner.candidates.length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <span className="wr-select" style={{ flex: '1 1 240px', minWidth: 0 }}>
                  <select aria-label="Add a reviewer" disabled={busy} value={pick} onChange={(e) => setPick(e.target.value)}>
                    <option value="">Pick a member of your organization</option>
                    {owner.candidates.map((c) => <option key={c.userId} value={c.userId}>{label(c)}</option>)}
                  </select>
                </span>
                <Button size={32} disabled={busy || !pick} onClick={() => void change(() => addReviewer(fleetId!, pick))}>Add reviewer</Button>
              </div>
            ) : <p className="wr-agent-cap" style={{ margin: 0 }}>Reviewers are members of your organization. Invite one to add them here.</p>}
            {note && errorLine(note)}
          </>
        )}
        {(fleets.length > 0 || fleetsFailed) && (
          <div style={{ display: 'grid', gap: 6 }}>
            <p style={{ margin: 0, fontSize: 'var(--fs-sm)', fontWeight: 600 }}>Fleets you review</p>
            {fleetsFailed && errorLine(fleetsFailed)}
            {cut && <p className="wr-agent-cap" style={{ margin: 0 }}>Showing {cut.listed} of {cut.total}.</p>}
            {fleets.map((f) => (
              <div key={f.fleetId} style={{ fontSize: 'var(--fs-md)' }}>
                <Link href={reviewerIndustryHref(f.fleetId)} className="wr-link">{f.fleetId}</Link>
                <span style={{ color: 'var(--tx2)' }}> · owned by {f.owner}</span>
                {f.ownerMustReopen && <span style={{ display: 'block', fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)' }}>The owner needs to open this fleet again before you can read it.</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </SettingsCard>
  );
}
