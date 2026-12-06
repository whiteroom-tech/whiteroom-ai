'use client';

// Audit › Audit trail › Compliance events (Rev 8, section 6): sign-offs,
// changes found since a sign-off and register entries recorded, from the
// stored trail, newest first, 50 a page. The fleet owner's only: anyone else
// gets nothing and no read is made. History only; current status is on
// Compliance checks.

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Button, DataTable, type Column } from '@whiteroom/ui';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { PlanLine } from '@/components/audit/PlanLine';
import { usePacks } from '@/hooks/usePacks';
import { agentNamesGet, complianceEvents, ControlDeniedError, isAuthError, isUnknownAction, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { reviewSignerNames } from '@/lib/review-actions';
import { INDUSTRY_PLAN_LINE, PLAN_REQUIRED } from '@/lib/industry-plan-words';
import { complianceHref } from '@/lib/packs';
import { reviewTime } from '@/lib/reviews';
import type { ComplianceCursor, ComplianceEvent } from '@/lib/whiteroom/types';
import {
  appendEvents, byIdsOf, eventKey, eventText, EVENTS_EMPTY, EVENTS_ERROR, EVENTS_HISTORY, EVENTS_LEGACY, EVENTS_OLD_ENGINE, EVENTS_START, EVENTS_TITLE,
} from '@/lib/compliance-events';

export type EventsLoad =
  | { kind: 'loading' }
  /** Not the owner (the dashboard refused), or no compliance checks for this fleet (404 not_available): nothing shows. */
  | { kind: 'hidden' }
  | { kind: 'old' }
  | { kind: 'plan' }
  | { kind: 'error' }
  /** `next`: the engine's cursor, kept as it came. `start`: the list reached the start of the trail. */
  | { kind: 'ok'; rows: ComplianceEvent[]; next: ComplianceCursor | null; start: boolean; legacy: boolean; more: 'idle' | 'busy' | 'error' };

/** What a failed read comes to. A sign-in failure is 'auth': the page signs out. */
export function eventsFailureOf(e: unknown): 'hidden' | 'old' | 'plan' | 'error' | 'auth' {
  if (e instanceof ControlDeniedError) return 'hidden';
  // A fleet without compliance checks: nothing to list, and trying again won't change that.
  if (e instanceof WhiteRoomApiError && e.status === 404 && e.code === 'not_available') return 'hidden';
  if (isUnknownAction(e)) return 'old';
  if (e instanceof WhiteRoomApiError && e.code === PLAN_REQUIRED) return 'plan';
  if (isAuthError(e)) return 'auth';
  return 'error';
}

const cap = { margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;

/**
 * Reads the fleet's compliance events while `enabled`. A reply for a fleet no
 * longer shown is dropped. `more()` reads the next page and appends it.
 */
export function useComplianceEvents(fleetId: string | null, enabled: boolean, onAuthError?: () => void, read: typeof complianceEvents = complianceEvents) {
  const [state, setState] = useState<{ fleetId: string; load: EventsLoad } | null>(null);
  const [names, setNames] = useState<{ fleetId: string; agents: Record<string, string>; signers: Record<string, string> } | null>(null);
  const current = useRef(fleetId);
  current.current = fleetId;
  // Whether a page is out, so a second click can't ask for the same page twice.
  const busy = useRef(false);
  // Kept in a ref: a new callback each render mustn't start the read again.
  const authError = useRef(onAuthError);
  authError.current = onAuthError;

  const signersFor = useCallback((asked: string, events: ComplianceEvent[]) => {
    const ids = byIdsOf(events);
    if (!ids.length) return;
    void reviewSignerNames(asked, ids).then((got) => {
      if (current.current === asked) setNames((n) => (n?.fleetId === asked ? { ...n, signers: { ...n.signers, ...got } } : n));
    }, () => {});
  }, []);

  const failed = useCallback((e: unknown): EventsLoad | null => {
    const f = eventsFailureOf(e);
    if (f !== 'auth') return { kind: f };
    if (!authError.current) return { kind: 'error' };
    authError.current();
    return null;
  }, []);

  const first = useCallback(async () => {
    if (!enabled || !fleetId) return;
    const asked = fleetId;
    busy.current = true;
    setState({ fleetId: asked, load: { kind: 'loading' } });
    setNames({ fleetId: asked, agents: {}, signers: {} });
    // Names are a nicety: without them the list shows agent ids.
    void agentNamesGet(asked).then((a) => {
      if (current.current === asked && a) setNames((n) => (n?.fleetId === asked ? { ...n, agents: a } : n));
    }, () => {});
    try {
      const page = await read(asked);
      if (current.current !== asked) return;
      setState({ fleetId: asked, load: { kind: 'ok', rows: appendEvents([], page.events), next: page.nextCursor, start: page.reachedStart, legacy: page.hasLegacyEvents, more: 'idle' } });
      signersFor(asked, page.events);
    } catch (e) {
      if (current.current !== asked) return;
      const load = failed(e);
      if (load) setState({ fleetId: asked, load });
    } finally {
      if (current.current === asked) busy.current = false;
    }
  }, [enabled, fleetId, read, failed, signersFor]);

  useEffect(() => { busy.current = false; void first(); }, [first]);

  const load: EventsLoad = state && state.fleetId === fleetId ? state.load : { kind: 'loading' };

  const more = useCallback(async () => {
    if (!fleetId || load.kind !== 'ok' || !load.next || busy.current) return;
    const asked = fleetId;
    const from = load.next;
    busy.current = true;
    const patch = (fn: (l: Extract<EventsLoad, { kind: 'ok' }>) => EventsLoad) =>
      setState((s) => (s && s.fleetId === asked && s.load.kind === 'ok' ? { fleetId: asked, load: fn(s.load) } : s));
    patch((l) => ({ ...l, more: 'busy' }));
    try {
      const page = await read(asked, from);
      if (current.current !== asked) return;
      patch((l) => ({ ...l, rows: appendEvents(l.rows, page.events), next: page.nextCursor, start: page.reachedStart, legacy: l.legacy || page.hasLegacyEvents, more: 'idle' }));
      signersFor(asked, page.events);
    } catch (e) {
      if (current.current !== asked) return;
      // The same reading as the first page: the plan line, hidden or the older-engine line replace the list;
      // only a passing failure keeps the rows with Try again. A rejected session signs out, never left busy.
      const next = failed(e);
      patch((l) => (!next ? { ...l, more: 'idle' } : next.kind === 'error' ? { ...l, more: 'error' } : next));
    } finally {
      if (current.current === asked) busy.current = false;
    }
  }, [fleetId, load, read, signersFor, failed]);

  const shown = names?.fleetId === fleetId ? names : null;
  return { load, retry: first, more, agentNames: shown?.agents ?? {}, signerNames: shown?.signers ?? {} };
}

/** The list for a loaded (or loading) read. Pure, so the tests render every state. */
export function ComplianceEventsView({ load, agentNames = {}, signerNames = {}, onRetry, onMore }: {
  load: EventsLoad;
  agentNames?: Record<string, string>;
  signerNames?: Record<string, string>;
  onRetry?: () => void;
  onMore?: () => void;
}) {
  if (load.kind === 'hidden') return null;
  const retry = onRetry && <Button size={28} onClick={onRetry}>Try again</Button>;
  const columns: Column<ComplianceEvent>[] = [
    { key: 'when', header: 'When', width: 'minmax(120px, .8fr)', render: (e) => <span style={{ whiteSpace: 'normal' }}>{reviewTime(e.time)}</span> },
    { key: 'agent', header: 'Agent', width: 'minmax(110px, 1fr)', render: (e) => <span style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{e.agentId ? (agentNames[e.agentId] ?? e.agentId) : '—'}</span> },
    { key: 'what', header: 'What happened', width: 'minmax(200px, 2.4fr)', render: (e) => <span style={{ whiteSpace: 'normal', padding: '6px 0' }}>{eventText(e, signerNames)}</span> },
    { key: 'review', header: 'Review', width: 'minmax(96px, .6fr)', render: (e) => (e.reviewId ? <Link href={complianceHref({ review: e.reviewId })} className="wr-link">Open review</Link> : null) },
  ];
  return (
    <SettingsCard id="compliance-events" title={EVENTS_TITLE} sub={<>{EVENTS_HISTORY} <Link href={complianceHref()} className="wr-link">Compliance checks</Link>.</>}>
      <div data-compliance-events style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
        {load.kind === 'loading' ? <p style={cap}>Loading compliance events…</p>
          : load.kind === 'old' ? <p style={cap}>{EVENTS_OLD_ENGINE}</p>
            : load.kind === 'plan' ? <PlanLine line={INDUSTRY_PLAN_LINE} owner />
              : load.kind === 'error' ? <Banner variant="error" actions={retry}>{EVENTS_ERROR}</Banner>
                : (
                  <>
                    <DataTable caption={EVENTS_TITLE} columns={columns} rows={load.rows} rowKey={eventKey} rowHeight={64} empty={EVENTS_EMPTY} />
                    {load.more === 'error' && <Banner variant="error" actions={onMore && <Button size={28} onClick={onMore}>Try again</Button>}>{EVENTS_ERROR}</Banner>}
                    {load.next && load.more !== 'error' && onMore && (
                      <div><Button size={32} onClick={onMore} busy={load.more === 'busy'} busyLabel="Loading…">Show more</Button></div>
                    )}
                    {load.start && load.rows.length > 0 && <p style={cap}>{EVENTS_START}</p>}
                    {load.legacy && <p style={cap}>{EVENTS_LEGACY}</p>}
                  </>
                )}
      </div>
    </SettingsCard>
  );
}

/**
 * The section on Audit trail. Shown, and read, only once the fleet's shared
 * packs read (the sidebar's, so no extra request) has come back with the
 * fleet's packs, which only its owner gets. While it's out, when it failed,
 * when packs are off or not offered, and for anyone who isn't the owner,
 * nothing renders and nothing is read. The BFF checks the owner and plan
 * again on the read itself.
 */
export function ComplianceEvents({ fleetId, onAuthError }: { fleetId: string; onAuthError?: () => void }) {
  const { load: packs } = usePacks(fleetId);
  const owner = packs.kind === 'ok';
  const { load, retry, more, agentNames, signerNames } = useComplianceEvents(fleetId, owner, onAuthError);
  if (!owner) return null;
  return <ComplianceEventsView load={load} agentNames={agentNames} signerNames={signerNames} onRetry={() => void retry()} onMore={() => void more()} />;
}
