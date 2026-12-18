'use client';

// Compliance checks, at /compliance (build spec Rev 9, Phase 1; moved out of
// Audit and renamed on screen in Rev 8 step 3). Which settings are in
// place for each agent under the industry's four questions, each beside the
// rule it relates to. The fleet's owner, and (Rev 10, N7) a reviewer of the
// fleet, read-only: no On switch, no tool editor or rule draft. Everything shown is the
// engine's pack_status reply as it came: totals and the contact row
// are the engine's. The owner also gets the exam export
// (Phase 4, ExamExport.tsx).
//
// Agent status (Rev 8 step 5, Dashboard UX spec D1): one word per agent, from
// lib/agent-standing.ts over the engine's sign-off summary, which the page's
// one pack_status read asks for (Rev 8 9.3). Without it in the reply (an
// older engine, a summary that couldn't be read) every agent reads Unknown
// and the rest of the page is as it was.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Banner, Button, CardRow, DataTable, FONT_MONO, MeterBar, pageOf, Pager, Panel, SegmentedControl, SegmentStrip, SplitBar, StatusPill, StatusWord, Toggle, type ChartToken, type Column, type PillTone, type StripSegment } from '@whiteroom/ui';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { AGENTS_PER_PAGE } from '@/lib/agent-paging';
import { usePacks } from '@/hooks/usePacks';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { PageHeader } from '@/components/citadel/PageChrome';
import { ToolTags } from '@/components/audit/ToolTags';
import { loadPackStatus, type PackStatusView } from '@/lib/pack-actions';
import { sharedPackStatus } from '@/lib/pack-status-shared';
import { changeFailureText, packSet } from '@/lib/whiteroom/client';
import type { PackAgentItem, PackCheckResult, PackSource, PacksGetResult } from '@/lib/whiteroom/types';
import {
  agentGapLink, agentGaps, agentRulesLine, gapLink, groupByQuestion, linesWrittenWords, noAreaNote, notLiveYet, PASSED_ROW_NOTE, pickFramework, pickPack, protectionGaps, saveFrameworkPick, savePackPick, storedFrameworkPick, storedPackPick, DRAFT_LABEL, isDraft, packNameInText, questionPendingNote, questionTileId, focusLinkTarget, refsShort, reviewHref, rowFix, scoreGap, scoreLine, STATUS_LABEL, STATUS_TONE,
  MAX_SENT_CONTACTS, reviewFleetOf, reviewerIndustryHref, type PacksLoad, type ProtectionGap, type QuestionGroup,
} from '@/lib/packs';
import { counted } from '@/lib/format';
import { countLine, fleetStandings, shownReason, SIGNOFFS_UNREAD, STANDING_LABEL, STANDING_TONE, standingFilter, type AgentStanding, type Standing } from '@/lib/agent-standing';
import { whereFilterOptions, whereMatches, whereRowText, WHERE_TITLE } from '@/lib/where';
import css from './industry-checks.module.css';
import { INDUSTRY_CATALOG } from '@/lib/sandbox/industry/recommend';
import { ReviewView, useReviewsSection } from '@/components/audit/Reviews';
import { useRowOpen } from '@/hooks/useRowOpen';
import { useLinkedSection } from '@/hooks/useLinkedSection';
import { CHANGE_LIMITS } from '@/lib/reviews';
import { PlanLine } from '@/components/audit/PlanLine';
import { ChangeCell } from '@/components/audit/ChangeWatch';
import { PackLines } from '@/components/audit/PackLines';
import { ExamExportPanel } from '@/components/audit/ExamExport';
import { PackRegulations } from '@/components/audit/PackRegulations';
import { EvidencePanel } from '@/components/audit/Evidence';
import { EVIDENCE_FRAMEWORKS, type EvidenceView } from '@/lib/evidence';
import { evidenceGet, WhiteRoomApiError } from '@/lib/whiteroom/client';

// The status badge lives in its own file so the Sandbox can use it without this view's server actions.
export { StatusBadge } from '@/components/audit/StatusBadge';

/** How much of the fleet's stored contacts this view has: cut at the cap, or not read at all. */
export type ContactsRead = { contactsPartial: boolean; contactsUnread: boolean; reviewer?: boolean };

/**
 * An agent's contact as the agent page's Contact panel names it: the owner by
 * default, or a contact who no longer counts. When the contacts read was cut
 * at its cap or failed, an agent missing from it is unknown, not the owner.
 */
export function contactText(c: { label: string; eligible: boolean } | undefined, read: ContactsRead = { contactsPartial: false, contactsUnread: false }): React.ReactNode {
  if (!c) return read.contactsPartial || read.contactsUnread ? <span style={{ color: 'var(--tx2)' }}>Not checked</span> : read.reviewer ? 'The owner' : 'You, the owner';
  return c.eligible ? c.label : <span style={{ color: 'var(--warn-tx)' }}>{c.label}, no longer eligible</span>;
}

/** "Not live yet": shown only while WhiteRoom found no gap in recording. */
export function NotLiveTag() {
  return <span style={{ padding: '0 8px', borderRadius: 99, border: '1px solid var(--warn)', color: 'var(--warn-tx)', fontSize: 'var(--fs-sm)', fontWeight: 600, whiteSpace: 'nowrap' }}>Not live yet</span>;
}

type StatusState = { key: string; view: PackStatusView } | null;

/**
 * Reads pack_status for one fleet and pack, with each agent's sign-off
 * summary. A reply that lands after the fleet or pack changed is dropped
 * (OneKeyPerAgent's model), and a new fleet starts empty, so the last fleet's
 * rows never show. `reload` swaps the new reply in place: what is showing
 * stays until it lands. Every read asks the server, and its reply is then the
 * one Overview and Data and Risk share (lib/pack-status-shared.ts).
 */
export function usePackStatus(fleetId: string, packId: string | null, on: boolean, read: typeof loadPackStatus = loadPackStatus) {
  const key = `${fleetId}/${packId ?? ''}`;
  const [state, setState] = useState<StatusState>(null);
  const current = useRef(key);
  current.current = key;
  const load = useCallback(async () => {
    if (!packId || !on) return;
    const asked = key;
    const view = await sharedPackStatus(fleetId, packId, 'owner', 2, () => read(fleetId, packId, undefined, true, true), true).catch((): PackStatusView => ({ ok: false, kind: 'error', error: 'Couldn’t load the compliance checks. Try again.' }));
    if (current.current === asked) setState({ key: asked, view });
  }, [fleetId, packId, on, key, read]);
  useEffect(() => { setState(null); void load(); }, [load]);
  return { view: state?.key === key ? state.view : null, reload: load };
}

/** Compliance checks, the page. */
export function IndustryChecksView() {
  const auth = useFleetAuth();
  const search = useSearchParams();
  const reviewFleet = auth.status === 'checking' ? null : reviewFleetOf(search.get('fleet'), auth.fleetId);
  // One review's page (Phase 2): ?review=<id>, on the fleet's Compliance checks.
  // A malformed id opens its page too, which says it isn't found: never the list instead.
  const reviewId = search.get('review') || null;
  const packs = usePacks(auth.status === 'authenticated' && !reviewFleet && !reviewId ? auth.fleetId : null);
  // A fleet the viewer reviews: no fleet session of theirs is needed, only their account (the server checks the grant).
  if (reviewFleet && auth.needs !== 'sign_in') {
    return reviewId ? <div className="wr-runs-page"><ReviewView key={`${reviewFleet}/${reviewId}`} fleetId={reviewFleet} reviewId={reviewId} reviewer /></div>
      : <ReviewerIndustryView fleetId={reviewFleet} asked={search.get('pack')} criterion={search.get('criterion')} />;
  }
  if (auth.status !== 'authenticated') return <FleetLogin auth={auth} />;
  if (reviewId) return <div className="wr-runs-page"><ReviewView key={`${auth.fleetId}/${reviewId}`} fleetId={auth.fleetId!} reviewId={reviewId} /></div>;
  return (
    <div className="wr-runs-page">
      <PageHeader title="Compliance checks" fleetId={auth.fleetId} />
      <div className="wr-page-body wr-page-body--pad" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
        <IndustryChecksBody key={auth.fleetId} fleetId={auth.fleetId!} load={packs.load} askedPack={search.get('pack')} criterion={search.get('criterion')} onRetry={packs.retry} onPacks={(data, forFleet) => packs.set(forFleet, { kind: 'ok', data })} />
      </div>
    </div>
  );
}

/**
 * Compliance checks for a fleet the viewer reviews (Rev 10, N7), read-only.
 * A reviewer can't read the owner's packs list (packs_get), so each pack the
 * dashboard's catalog knows is asked with pack_status, and only the ones the
 * fleet has on are offered. A pack the engine answers pack_not_offered for
 * (another region's) is left out as if the catalog didn't have it. Each evidence framework the dashboard knows (SOC 2) is asked
 * with evidence_get the same way, and offered when it answers. The pack shown follows the address's `pack`. The
 * server decides whether the viewer reviews this fleet: anyone else gets its
 * refusal's words, not a view.
 */
export function ReviewerIndustryView({ fleetId, asked, criterion = null, read = loadPackStatus, readEvidence = evidenceGet }: {
  fleetId: string; asked: string | null; criterion?: string | null; read?: typeof loadPackStatus; readEvidence?: typeof evidenceGet;
}) {
  const router = useRouter();
  type Probe = { id: string; name: string; view: PackStatusView | null };
  const [probe, setProbe] = useState<{ fleetId: string; views: Probe[]; frameworks: Array<{ id: string; name: string; view?: EvidenceView }> } | null>(null);
  const current = useRef(fleetId);
  current.current = fleetId;
  const readOne = useCallback((asking: string, id: string) =>
    // With the sign-off summary and each agent's area, so the pack shown needs no second read. A pack that is off is refused before any of that work.
    sharedPackStatus(asking, id, 'reviewer', 2, () => read(asking, id, undefined, true, true), true).catch((): PackStatusView => ({ ok: false, kind: 'error', error: 'Couldn’t load the compliance checks. Try again.' })), [read]);
  const load = useCallback(async () => {
    const asking = fleetId;
    setProbe(null);
    const [read, evidence] = await Promise.all([
      Promise.all(INDUSTRY_CATALOG.packs.map(async (p) => ({ id: p.id, name: p.name, view: await readOne(asking, p.id) }))),
      // A framework that doesn't answer (not offered, not a reviewer, a failure) isn't offered here.
      Promise.all(EVIDENCE_FRAMEWORKS.map(async (f) => {
        try {
          const view = await readEvidence(asking, f.id);
          return { id: f.id, name: view.framework.name, view };
        } catch (e) {
          // Refused (not offered, not a reviewer, the plan, an older engine): not listed. A failure to reach it: listed, and its view says it couldn't load, with Try again.
          return e instanceof WhiteRoomApiError && (e.status === undefined || e.status >= 500 || e.status === 429) ? { id: f.id, name: f.name, view: undefined } : null;
        }
      })),
    ]);
    const views = read.filter((v) => !(v.view && !v.view.ok && v.view.notOffered));
    if (current.current === asking) setProbe({ fleetId: asking, views, frameworks: evidence.filter((f) => f !== null) });
  }, [fleetId, readOne, readEvidence]);
  useEffect(() => { void load(); }, [load]);
  // Try again for one pack: only that pack is read again.
  const retryOne = useCallback(async (id: string) => {
    const asking = fleetId;
    const set = (view: PackStatusView | null) => setProbe((p) => (p && p.fleetId === asking ? { ...p, views: p.views.map((v) => (v.id === id ? { ...v, view } : v)) } : p));
    set(null);
    const view = await readOne(asking, id);
    if (current.current !== asking) return;
    // Not offered after all: dropped, like on the first read.
    if (!view.ok && view.notOffered) setProbe((p) => (p && p.fleetId === asking ? { ...p, views: p.views.filter((v) => v.id !== id) } : p));
    else set(view);
  }, [fleetId, readOne]);

  const views = probe?.fleetId === fleetId ? probe.views : null;
  const on = views?.filter((v) => v.view?.ok) ?? [];
  const failed = views?.filter((v) => v.view && !v.view.ok && v.view.kind === 'error') ?? [];
  const pending = views?.filter((v) => v.view === null) ?? [];
  // The address's pack is shown only if it's on; the first one on otherwise, only when the address names none.
  const askedProbe = asked ? views?.find((v) => v.id === asked) : undefined;
  const shown = asked ? on.find((v) => v.id === asked) : on[0];
  const frameworks = probe?.fleetId === fleetId ? probe.frameworks : [];
  // A framework shows when the address names it, or when no industry pack is on.
  const framework = asked ? frameworks.find((f) => f.id === asked) : shown ? undefined : frameworks[0];
  // Nothing on and nothing failed: the server's own words (not a reviewer, the owner must reopen, none on).
  const refusal = views?.map((v) => v.view).find((v): v is Extract<PackStatusView, { ok: false }> => !!v && !v.ok && v.kind !== 'error');
  const chooser = on.length + frameworks.length > (shown || framework ? 1 : 0) && (
    <PackChooser packs={on} frameworks={frameworks} value={framework?.id ?? shown?.id ?? null} onChange={(id) => router.replace(reviewerIndustryHref(fleetId, id))} />
  );
  const askedLine = asked && !shown && !framework && on.length > 0 && !(askedProbe && (askedProbe.view === null || (askedProbe.view && !askedProbe.view.ok && askedProbe.view.kind === 'error')))
    ? `${askedProbe?.name ?? asked} isn’t turned on for this fleet.` : null;
  return (
    <div className="wr-runs-page">
      <PageHeader title="Compliance checks" fleetId={fleetId} badge={<span className="wr-agent-cap">Reviewer</span>} />
      <div className="wr-page-body wr-page-body--pad" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>
        {!views ? <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p> : (
          <>
            {failed.map((f) => (
              <Banner key={f.id} variant="error" actions={<Button size={28} onClick={() => void retryOne(f.id)}>Try again</Button>}>Couldn’t load the {f.name} checks.</Banner>
            ))}
            {pending.length > 0 && <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p>}
            {framework ? <EvidencePanel key={`${fleetId}/${framework.id}`} fleetId={fleetId} framework={framework} chooser={chooser || null} reviewer criterion={criterion} initial={framework.view} read={readEvidence} />
              : shown?.view?.ok ? <ReviewerChecks fleetId={fleetId} packId={shown.id} view={shown.view} chooser={chooser || null} />
              : askedLine ? <Panel title="Compliance checks" actions={chooser || undefined}><p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>{askedLine}</p></Panel>
              : on.length === 0 && failed.length === 0 && pending.length === 0
                ? <Panel title="Compliance checks"><p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>{refusal?.error ?? 'Compliance checks aren’t available for this fleet.'}</p></Panel>
                : null}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The page's blocks down to Reviews, in the page's grid. A link to a block (…#reviews-button) lands on it as the
 * blocks above it load and grow (useLinkedSection, as on Settings).
 */
function LinkedBlocks({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLinkedSection(box);
  return <div ref={box} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start', minWidth: 0 }}>{children}</div>;
}

/** A reviewer's loaded pack with the fleet's reviews: one reviews read, kept across a pack switch. */
function ReviewerChecks({ fleetId, packId, view, chooser }: { fleetId: string; packId: string; view: Extract<PackStatusView, { ok: true }>; chooser: React.ReactNode }) {
  const reviews = useReviewsSection(fleetId, { reviewFleet: fleetId, reviewer: true });
  return <LinkedBlocks>
    <IndustryStatus key={packId} view={view} chooser={chooser} reviewFleet={fleetId} reviewsLine={reviews.line} />
    {reviews.row}
  </LinkedBlocks>;
}

/** What the packs read came to: loading, hidden, couldn't load, or the view. */
export function IndustryChecksBody({ fleetId, load, askedPack = null, criterion = null, onRetry, onPacks, read }: {
  /** `askedPack`: the address's `pack`, shown first when the engine ships it. `criterion`: with a framework, the request whose row starts open. */
  fleetId: string; load: PacksLoad; askedPack?: string | null; criterion?: string | null; onRetry: () => void; onPacks: (data: PacksGetResult, fleetId: string) => void; read?: typeof loadPackStatus;
}) {
  if (load.kind === 'loading') return <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p>;
  if (load.kind === 'hidden') return <Panel title="Compliance checks"><p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>Compliance checks aren’t available for this fleet.</p></Panel>;
  if (load.kind === 'error') {
    return <Banner variant="error" actions={<Button size={28} onClick={onRetry}>Try again</Button>}>Couldn’t load the compliance checks.</Banner>;
  }
  // A list read for another fleet never reaches this one's view.
  if (load.data.fleetId !== fleetId) return <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p>;
  return <IndustryPacks fleetId={fleetId} data={load.data} asked={askedPack} criterion={criterion} onPacks={onPacks} read={read} />;
}

type Named = { id: string; name: string };

/** The page's chooser. Regulation packs and evidence frameworks are different things, so with both on offer each kind gets its own named group. */
export function PackChooser({ packs, frameworks, value, onChange }: { packs: readonly Named[]; frameworks: readonly Named[]; value: string | null; onChange: (id: string) => void }) {
  const group = (label: string, list: readonly Named[]) => (
    <SegmentedControl<string> label={label} size={26} value={list.some((p) => p.id === value) ? value : null} onChange={onChange} options={list.map((p) => ({ value: p.id, label: p.name }))} />
  );
  if (packs.length === 0 || frameworks.length === 0) return group('Pack', [...packs, ...frameworks]);
  const cap = { fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 20px' }}>
      <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}><span style={cap} aria-hidden="true">Regulations</span>{group('Regulations', packs)}</span>
      <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}><span style={cap} aria-hidden="true">Frameworks</span>{group('Frameworks', frameworks)}</span>
    </div>
  );
}

/**
 * The Pack chooser and the one body it picks: an industry pack's checks, or an
 * evidence framework's (SOC 2). Only the chosen body is mounted, so a
 * framework makes no pack_status or reviews call and a pack makes no evidence
 * call. A framework's id never reaches pickPack, pack_set or pack_status.
 */
function IndustryPacks({ fleetId, data, asked: fromAddress, criterion, onPacks, read }: {
  fleetId: string; data: PacksGetResult; asked: string | null; criterion: string | null; onPacks: (d: PacksGetResult, fleetId: string) => void; read?: typeof loadPackStatus;
}) {
  const [asked, setAsked] = useState<string | null>(fromAddress);
  // A new pack in the address (sidebar or an alert link) while already on the page.
  const [lastFrom, setLastFrom] = useState(fromAddress);
  if (fromAddress !== lastFrom) { setLastFrom(fromAddress); setAsked(fromAddress); }
  const frameworks = data.frameworks ?? [];
  const framework = pickFramework(data, asked, storedFrameworkPick(fleetId));
  const packId = pickPack(data, framework ? null : asked, storedPackPick(fleetId));
  const choose = (v: string) => {
    const isFramework = frameworks.some((f) => f.id === v);
    // A framework's pick has its own key, cleared by picking a pack: the pack pick Home and Data & Risk follow is left alone.
    saveFrameworkPick(fleetId, isFramework ? v : null);
    if (!isFramework) savePackPick(fleetId, v);
    setAsked(v);
  };
  const chooser = data.available.length + frameworks.length > 1 && <PackChooser packs={data.available} frameworks={frameworks} value={framework?.id ?? packId} onChange={choose} />;
  if (framework) return <EvidencePanel key={`${fleetId}/${framework.id}`} fleetId={fleetId} framework={framework} chooser={chooser || null} criterion={criterion} />;
  return <PackBody fleetId={fleetId} data={data} packId={packId} chooser={chooser || null} onPacks={onPacks} read={read} />;
}

/** One industry pack: its switch, its checks, the exam export and the fleet's reviews. */
function PackBody({ fleetId, data, packId, chooser, onPacks, read }: {
  fleetId: string; data: PacksGetResult; packId: string; chooser: React.ReactNode; onPacks: (d: PacksGetResult, fleetId: string) => void; read?: typeof loadPackStatus;
}) {
  const pack = data.available.find((p) => p.id === packId)!;
  const on = data.on.some((o) => o.packId === packId);
  const status = usePackStatus(fleetId, packId, on, read);
  // Reviews (Phase 2): made from industry tests in the Sandbox, whether or not a pack is on here.
  const reviews = useReviewsSection(fleetId);
  const [switching, setSwitching] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function turn(next: boolean) {
    if (switching) return;
    setSwitching(true);
    setNote(null);
    try {
      const list = await packSet(fleetId, packId, next);
      // Named with its fleet: after a fleet switch the page drops it.
      onPacks({ ...data, on: list }, fleetId);
    } catch (e) {
      setNote(changeFailureText(e, 'Couldn’t change it. Nothing changed. Try again.'));
    }
    setSwitching(false);
  }

  const toggle = <Toggle checked={on} disabled={switching} label={`${pack.name} checks`} onChange={(v) => void turn(v)} />;
  const failed = note && <p role="alert" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{note}</p>;

  if (!on) {
    return (
      <LinkedBlocks>
        <Panel title="Compliance checks" actions={chooser || undefined}>
          <div style={{ display: 'grid', gap: 10 }}>
            <p style={{ margin: 0, fontSize: 'var(--fs-md)' }}>Shows which controls are configured for {packNameInText(pack.name)} agents, each beside the rule it relates to. Turning it on adds and enforces no rule.</p>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontSize: 'var(--fs-sm)', fontWeight: 600 }}>{toggle}Turn on {pack.name} checks</label>
            {failed}
          </div>
        </Panel>
        {reviews.row}
      </LinkedBlocks>
    );
  }

  const view = status.view;
  return (
    <LinkedBlocks>
      {!view ? <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p>
        : !view.ok ? (
          view.kind === 'error'
            ? <Banner variant="error" actions={<Button size={28} onClick={() => void status.reload()}>Try again</Button>}>Couldn’t load the compliance checks.</Banner>
            : <Panel title={pack.name}>{view.kind === 'plan' ? <PlanLine line={view.error} owner /> : <p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>{view.error}</p>}</Panel>
        ) : (
          <>
            {/* Keyed by pack: another industry starts with no filter, on its first page. A reload keeps both. */}
            <IndustryStatus key={packId} view={view} chooser={chooser || null} toggle={toggle} reviewsLine={reviews.line} fleetId={fleetId} onLinesSaved={() => void status.reload()}
              tools={<ToolTags fleetId={fleetId} agents={view.status.agents.items.map((a) => a.agentId)} onSaved={() => void status.reload()} />} />
            {/* The exam export (Phase 4): the owner's only (P4-2). A loaded view has passed the plan gate (P4-1). */}
            {showExamExport(view) && <ExamExportPanel key={`${fleetId}/${packId}`} fleetId={fleetId} packId={packId}
              linesWritten={linesWrittenWords(view.status.pack)} />}
          </>
        )}
      {failed}
      {reviews.row}
    </LinkedBlocks>
  );
}

/** Whether the exam export is offered: a loaded view (so the plan allows it), read as the fleet's owner, never as a reviewer, for a pack that offers it. */
export function showExamExport(view: PackStatusView | null): boolean {
  return !!view && view.ok && !view.reviewer && view.status.pack.examExport !== false;
}

/** A status's colour in a chart: the word's tone, and neutral for the plain ones. */
const TONE_TOKEN: Record<(typeof STANDING_TONE)[Standing], ChartToken> = { ok: 'ok', warn: 'warn', bad: 'bad', plain: 'chart-neutral' };
const TONE_PILL: Record<(typeof STANDING_TONE)[Standing], PillTone> = { ok: 'ok', warn: 'warn', bad: 'bad', plain: 'muted' };

/** The line under the count words when the engine has no sign-off summary to give. */
export const STATUS_OLD_ENGINE = 'Agent status needs a newer WhiteRoom server.';
export const OUR_CHECKS_NOTE = `Our checks only. ${PASSED_ROW_NOTE}`;

/** An agent's eight settings as a strip: passed, didn't pass, not set up, incomplete. */
function settingsStrip(a: PackAgentItem): StripSegment[] {
  return [
    { count: a.rows.passed, token: 'ok', label: 'passed' },
    { count: a.rows.notPassed, token: 'bad', label: 'didn’t pass' },
    { count: a.rows.notSetUp, token: 'warn', label: 'not set up' },
    { count: a.rows.incomplete, token: 'chart-neutral', label: 'incomplete', pattern: 'outline' },
  ];
}

type AgentRow = { agent: PackAgentItem; standing: AgentStanding };

/** One question: how many evaluated agents pass every setting under it, and the rules its rows cite, one click away. */
function QuestionTile({ group: g, sources }: { group: QuestionGroup; sources: Record<string, PackSource> }) {
  const [cited, setCited] = useState(false);
  const q = g.question.agents;
  const id = questionTileId(g.question.id);
  const refs = refsShort(sources, g.checks.flatMap((c) => c.refs));
  return (
    <div id={id} tabIndex={-1} className={`wr-panel ${css.tile}`}>
      <div style={{ fontWeight: 600 }}>{g.question.label}</div>
      {q ? (
        <>
          <div className={css.tileFigure}><strong>{q.allPassed.toLocaleString('en-US')}</strong> of {q.evaluated.toLocaleString('en-US')} evaluated pass</div>
          <MeterBar value={q.allPassed} max={q.evaluated} token={q.evaluated > 0 && q.allPassed === q.evaluated ? 'ok' : 'warn'} label={`${g.question.label} Agents passing every setting`} interactive={false} />
        </>
      ) : (
        <>
          <div className={css.tileFigure}>Not checked yet</div>
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{questionPendingNote(g.checks)}</div>
        </>
      )}
      {refs && (
        <>
          <button type="button" className={css.cite} aria-expanded={cited} aria-controls={`${id}-rules`} onClick={() => setCited((c) => !c)}>
            <span className={css.chev} aria-hidden="true">›</span>Rules cited
          </button>
          <div id={`${id}-rules`} hidden={!cited} style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', overflowWrap: 'anywhere' }}>{refs}</div>
        </>
      )}
    </div>
  );
}

/** How many gaps show before "N more gaps". */
const GAPS_SHOWN = 3;

/**
 * Protection gaps: every row that didn't pass, once, from the reply's checks.
 * `linkOf`: a gap's link to where it is fixed, or null (a reviewer gets none).
 * A closed row that says its counts, opened when a
 * check didn't pass (useRowOpen: never shut by itself).
 */
function ProtectionGaps({ checks, linkOf }: { checks: PackCheckResult[]; linkOf: (c: PackCheckResult) => ReturnType<typeof gapLink> }) {
  const [all, setAll] = useState(false);
  const { fleet, agent } = useMemo(() => protectionGaps(checks), [checks]);
  const total = fleet.length + agent.length;
  const failed = checks.filter((c) => c.status === 'not_passed').length;
  const [open, toggle] = useRowOpen([], failed > 0);
  if (total === 0) return null;
  const line = [
    fleet.length > 0 && counted(fleet.length, 'fleet setting'),
    agent.length > 0 && counted(agent.length, 'agent gap'),
    failed > 0 && `${failed.toLocaleString('en-US')} didn’t pass`,
  ].filter(Boolean).join(' · ');
  const room = all ? total : GAPS_SHOWN;
  const groups = [
    { title: 'Fleet settings', gaps: fleet.slice(0, room) },
    { title: 'Agent gaps', gaps: agent.slice(0, Math.max(0, room - fleet.length)) },
  ].filter((g) => g.gaps.length > 0);
  const row = ({ check: c, state, tone }: ProtectionGap) => {
    const fix = rowFix(c);
    const link = linkOf(c);
    return (
      <li key={c.id} className={css.gap} data-gap={c.id}>
        <span className={css.gapWhat}>
          <strong>{c.label}</strong>
          {c.reason && <span> {c.reason}</span>}
          {fix && <span> {fix}</span>}
        </span>
        <span className={css.gapState} data-tone={tone}>{state}</span>
        {link && (link.href.startsWith('#')
          ? <a href={link.href} className="wr-link" onClick={focusLinkTarget}>{link.label}</a>
          : <Link href={link.href} className="wr-link">{link.label}</Link>)}
      </li>
    );
  };
  return (
    <section aria-label="Protection gaps" className={css.gapsRow} data-protection-gaps={open ? 'open' : 'closed'}>
      <CardRow heading level={2} id="protection-gaps-h" bodyId="protection-gaps-body" label="Protection gaps" open={open} onToggle={toggle}
        note={line} tone={failed > 0 ? 'bad' : 'warn'}>
        <div className={css.gaps}>
          <div id="protection-gaps-list">
          {groups.map((g) => (
            <div key={g.title}>
              <h3 className={css.bucket}>{g.title}</h3>
              <ul className={css.gapList}>{g.gaps.map(row)}</ul>
            </div>
          ))}
          </div>
          {total > GAPS_SHOWN && (
            <button type="button" className={css.cite} aria-expanded={all} aria-controls="protection-gaps-list" onClick={() => setAll((a) => !a)}>
              <span className={css.chev} aria-hidden="true">›</span>{all ? 'Show fewer' : counted(total - GAPS_SHOWN, 'more gap')}
            </button>
          )}
        </div>
      </CardRow>
    </section>
  );
}

/** One agent's settings that didn't pass or aren't set up, each with its fix and where to make it. `linkOf` null: a reviewer gets no links. */
function AgentGaps({ id, agent, gaps, linkOf }: { id: string; agent: PackAgentItem; gaps: ReturnType<typeof agentGaps>; linkOf: ((c: PackCheckResult) => ReturnType<typeof gapLink>) | null }) {
  return (
    <ul id={id} className={`${css.gapList} ${css.agentGaps}`} data-agent-gaps={agent.agentId} aria-label={`Settings to fix for ${agent.name ?? agent.agentId}`}>
      {gaps.map(({ check: c, status }) => {
        const fix = rowFix(c);
        const link = linkOf?.(c) ?? null;
        return (
          <li key={c.id} className={css.gap}>
            <span className={css.gapWhat}>
              <strong>{c.label}</strong>
              {fix && <span> {fix}</span>}
              {c.scope === 'fleet' && <span> Applies to every agent.</span>}
            </span>
            <span className={css.gapState} data-tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</span>
            {link && (link.href.startsWith('#')
              ? <a href={link.href} className="wr-link" onClick={focusLinkTarget}>{link.label}</a>
              : <Link href={link.href} className="wr-link">{link.label}</Link>)}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The view for a loaded reply. Pure, so /dev and the tests render it with sample data.
 * `now`: the clock an exception's end date is read against.
 */
export function IndustryStatus({ view, chooser = null, toggle = null, tools = null, reviewsLine = null, reviewFleet, now, fleetId, onLinesSaved, linesSave }: {
  view: Extract<PackStatusView, { ok: true }>;
  chooser?: React.ReactNode;
  toggle?: React.ReactNode;
  tools?: React.ReactNode;
  /** The line under the status bar when a review needs action (useReviewsSection). */
  reviewsLine?: React.ReactNode;
  /** The owner's: with both, Lines written has a Change button. A reviewer passes neither. */
  fleetId?: string;
  onLinesSaved?: () => void;
  /** /dev and tests: stands in for the save. */
  linesSave?: (lines: string[] | null) => Promise<unknown>;
  /** Shown to a reviewer of this fleet: each review link names it. */
  reviewFleet?: string;
  now?: Date;
}) {
  const { status, contacts, contactsPartial } = view;
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Standing | null>(null);
  // The place picked in "Where it operates": a place's code, "not set", or '' for every agent.
  const [place, setPlace] = useState('');
  // The agent whose settings that didn't pass are listed under its row.
  const [open, setOpen] = useState<string | null>(null);
  const gapsId = `${useId()}-gaps`;
  // Read again with each reply, so an exception that ended while the page was open stops counting.
  const clock = useMemo(() => now ?? new Date(), [status, now]);
  const items = status.agents.items;
  const rows = useMemo<AgentRow[]>(() => fleetStandings(status, clock), [status, clock]);
  const gapsOf = useMemo(() => new Map(items.map((a) => [a.agentId, agentGaps(a, status.checks)])), [items, status.checks]);
  const line = useMemo(() => countLine(status, rows), [status, rows]);
  // A word that no agent has any more (after a reload) filters nothing.
  const filter = line.parts.some((p) => p.status === picked) ? picked : null;
  // Where agents operate (regulations by agent spec 7.2): only with the engine's day in the reply. Without it, no line and no filter.
  const whereOn = !!status.whereAsOf;
  const places = useMemo(() => (whereOn ? whereFilterOptions(items) : []), [whereOn, items]);
  // A place no agent names any more (after a reload) filters nothing.
  const placeFilter = places.some((o) => o.value === place) ? place : '';
  // When that happens the list is the whole list again, from its first page, as when the viewer clears the filter.
  useEffect(() => { if (place && !placeFilter) { setPlace(''); setPage(0); } }, [place, placeFilter]);
  const byStatus = filter ? rows.filter(standingFilter(filter)) : rows;
  // Client side, over the one reply. The counts above still cover every agent.
  const listed = placeFilter ? byStatus.filter((r) => whereMatches(r.agent.where, placeFilter)) : byStatus;
  const shown = pageOf(listed, page, AGENTS_PER_PAGE);
  const notLive = items.filter(notLiveYet).length;
  const sources = status.pack.sources;
  const groups = groupByQuestion(status);
  // Change detection (Phase 3): a column only when the engine sends it for some agent.
  const changes = items.some((a) => a.changed);
  const pick = (s: Standing | null) => { setPicked(s); setPage(0); };
  // An engine without the summary: said once, in place of "some sign-offs couldn't be read".
  const notes = status.flags.signoff ? line.notes : [...line.notes.filter((n) => n !== SIGNOFFS_UNREAD), STATUS_OLD_ENGINE];
  // The rules for each agent's work (spec compliance-per-agent-regulations §4.2 a): only with the pack's agent types and a
  // read of the areas. Without either (an older engine, a failed read, a caller that didn't ask) the table is as it was.
  const agentTypes = status.pack.agentTypes;
  const areas = view.areas && !view.areasUnread && agentTypes?.length ? view.areas : null;
  // The owner's count of agents with no area; a reviewer gets no prompt.
  const noArea = areas && !view.reviewer ? items.filter((a) => !Object.hasOwn(areas, a.agentId)).length : 0;
  // A gap's link: none for a reviewer, and none to the tools row where the page has no such row.
  const shownLink = (link: ReturnType<typeof gapLink>) => (link?.href.startsWith('#') && !tools ? null : link);
  const gapLinkOf = (c: PackCheckResult) => shownLink(view.reviewer ? null : gapLink(c));

  const columns: Column<AgentRow>[] = [
    {
      key: 'agent', header: 'Agent', width: 'minmax(var(--ic-agent-min, 200px), 1.5fr)', render: ({ agent: a }) => (
        <span style={{ display: 'grid', minWidth: 0, padding: '6px 0', whiteSpace: 'normal' }}>
          <Link href={reviewHref(a.agentId, status.pack.id, reviewFleet)} className="wr-link" style={{ fontWeight: 600, color: a.name ? undefined : 'var(--warn-tx)', whiteSpace: 'normal' }}>{a.name ?? 'No name'}</Link>
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 8px' }}>
            <span style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', overflowWrap: 'anywhere' }}>{a.agentId}</span>
            {notLiveYet(a) && <NotLiveTag />}
          </span>
          {areas && Object.hasOwn(areas, a.agentId) && (
            <span data-agent-rules={a.agentId} style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{agentRulesLine(sources, agentTypes, areas[a.agentId], !!status.pack.linesWritten, status.pack.linesTitle)}</span>
          )}
          {whereOn && a.where && (
            <span data-agent-where={a.agentId} style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>Where: {whereRowText(a.where.codes)}</span>
          )}
        </span>
      ),
    },
    {
      // On wider screens, wide enough for the longest word ("Passing with exceptions") at any text size.
      // On a phone both minimums shrink (globals.css) so Agent and Status fit side by side before the rest scrolls; there the word wraps, and is never cut.
      key: 'status', header: 'Status', width: 'minmax(var(--ic-status-min, 13.5rem), 1.2fr)', render: (row) => (
        <span className={css.status}>
          <StatusWord status={row.standing.status} reason={shownReason(row) ?? undefined} />
        </span>
      ),
    },
    { key: 'contact', header: 'Contact', width: 'minmax(140px, 1fr)', render: ({ agent: a }) => contactText(contacts[a.agentId], view) },
    {
      // One line where there is room: the strip, the count, the gap, and the link at the row's end. It wraps in a narrow column.
      key: 'review', header: 'Review', width: 'minmax(220px, 3fr)', render: ({ agent: a }) => (
        <span className={css.review}>
          <SegmentStrip label="Settings" segments={settingsStrip(a)} />
          <span style={{ fontFamily: FONT_MONO, fontWeight: 600 }}>{scoreLine(a)}</span>
          {scoreGap(a) && (gapsOf.get(a.agentId)?.length
            // The count opens the settings behind it, under the row.
            ? <button type="button" className={css.gapToggle} data-tone={a.rows.notPassed ? 'bad' : 'warn'} aria-expanded={open === a.agentId} aria-controls={open === a.agentId ? gapsId : undefined} data-agent-gaps-toggle={a.agentId}
                aria-label={`${scoreGap(a)} for ${a.name ?? a.agentId}`} onClick={() => setOpen((o) => (o === a.agentId ? null : a.agentId))}>
                <span className={css.chev} aria-hidden="true">›</span>{scoreGap(a)}
              </button>
            : <span style={{ fontSize: 'var(--fs-sm)', color: a.rows.notPassed ? 'var(--bad)' : 'var(--warn-tx)' }}>{scoreGap(a)}</span>)}
          {/* The count alone doesn't say which settings: the review lists each one. */}
          <Link href={reviewHref(a.agentId, status.pack.id, reviewFleet)} className={`wr-link ${css.reviewLink}`} aria-label={`See each setting for ${a.name ?? a.agentId}`} data-review-details>See each setting</Link>
        </span>
      ),
    },
    ...(changes ? [{ key: 'changed', header: 'Since sign-off', width: 'minmax(200px, 1.3fr)', render: ({ agent: a }: AgentRow) => <ChangeCell watch={a.changed} /> }] : []),
  ];

  return (
    <>
      <section aria-label="Industry" className="wr-panel" style={{ padding: '12px 20px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 14px' }}>
        <span style={{ fontWeight: 600 }}>{status.pack.name}</span>
        <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
          {status.scope.evaluated} {status.scope.evaluated === 1 ? 'agent' : 'agents'} evaluated{notLive > 0 ? ` · ${notLive} not live yet` : ''}
        </span>
        <PackLines lines={status.pack.lines ?? []} written={status.pack.linesWritten ?? null} title={status.pack.linesTitle}
          owner={fleetId && onLinesSaved && !view.reviewer ? { fleetId, packId: status.pack.id, onSaved: onLinesSaved } : undefined} onSave={linesSave} />
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {chooser}
          {toggle && <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--fs-sm)' }}>{toggle}On</label>}
        </span>
        {isDraft(status.pack.counselReviewedOn) && <span data-draft style={{ flexBasis: '100%', fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)' }}>{DRAFT_LABEL}</span>}
        {status.scope.gapsFound && <span style={{ flexBasis: '100%', fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)' }}>WhiteRoom found gaps in what it could see, so a passed row may not cover every call.</span>}
        {status.scope.contacts !== 'supplied' && <span style={{ flexBasis: '100%', fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)' }}>{contactsPartial || status.scope.contacts === 'too_many'
          ? `More than ${MAX_SENT_CONTACTS.toLocaleString('en-US')} agents have a contact set, so the contact row isn’t checked.`
          : 'Contacts couldn’t be read, so the contact row isn’t checked.'}</span>}
      </section>

      <section aria-label="Agents by status" data-count-line className={`wr-panel ${css.count}`}>
        {(line.parts.length > 0 || places.length > 0) && <div className={css.words}>
          {line.parts.map((p) => (
            <button key={p.status} type="button" className={css.word} aria-pressed={filter === p.status} onClick={() => pick(filter === p.status ? null : p.status)}>
              <StatusPill label={p.label} tone={TONE_PILL[STANDING_TONE[p.status]]} /><strong>{p.count.toLocaleString('en-US')}</strong>
            </button>
          ))}
          {filter && <span className={css.all}><Button size={28} onClick={() => pick(null)}>Show all</Button></span>}
          {places.length > 0 && (
            <label className={css.place} data-where-filter>
              <span>{WHERE_TITLE}</span>
              <span className="wr-select">
                <select value={placeFilter} onChange={(e) => { setPlace(e.target.value); setPage(0); }}>
                  <option value="">All agents</option>
                  {places.map((o) => <option key={o.value} value={o.value}>{o.label} ({o.count.toLocaleString('en-US')})</option>)}
                </select>
              </span>
            </label>
          )}
        </div>}
        <SplitBar label="Agents by status"
          parts={line.parts.map((p) => ({ label: STANDING_LABEL[p.status], value: p.count, token: TONE_TOKEN[STANDING_TONE[p.status]] }))} />
        <p className={css.notes}>
          {notes.map((n) => <span key={n} className={css.amber}>{n}</span>)}
          <span>{OUR_CHECKS_NOTE}</span>
        </p>
      </section>

      {reviewsLine}

      <section aria-label="By question" className={css.tiles}>
        {groups.map((g) => <QuestionTile key={g.question.id} group={g} sources={sources} />)}
      </section>

      <ProtectionGaps checks={status.checks} linkOf={gapLinkOf} />

      {noArea > 0 && <p data-no-area-note style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{noAreaNote(noArea)}</p>}

      <DataTable caption="By agent" columns={columns} rows={shown.rows} rowKey={(r) => r.agent.agentId} rowHeight={64}
        expandedKey={open ?? undefined} renderExpanded={({ agent: a }) => <AgentGaps id={gapsId} agent={a} gaps={gapsOf.get(a.agentId) ?? []} linkOf={view.reviewer ? null : (c) => shownLink(agentGapLink(c, a.agentId))} />}
        empty={placeFilter && rows.length > 0 ? 'No agents match.' : 'No agents yet. Agents show here once they’re registered or make a production call.'}
        footer={shown.pages > 1 ? <Pager label="Agents" one="agent" per={AGENTS_PER_PAGE} page={shown.page} total={listed.length} onPage={setPage} /> : undefined} />

      <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>An agent’s name opens its review, with every row and the rule it relates to.{changes ? ` ${CHANGE_LIMITS}` : ''}</p>

      <PackRegulations sources={sources} checks={status.checks} questions={groups.map((g) => g.question.id)} byAgent={areas !== null && Object.keys(areas).length > 0}
        listedFor={linesWrittenWords(status.pack)} whereAsOf={status.whereAsOf} whereSummary={status.whereSummary} />

      {tools}
    </>
  );
}
