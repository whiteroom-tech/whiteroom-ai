'use client';

// One agent's review (build spec Rev 9, Phase 1): a view of the agent page,
// opened from the agent's name in Compliance checks. The eight setting
// rows are answered; the practice-test rows and the owner's statement read
// "Not checked yet". Each row relates to a rule; none is worded as meeting
// one, and a setting is never worded as tested behaviour. Only registered
// production agents have one: the engine answers 404 for any other id, and
// the page says "Agent not found". The fleet's owner, and (Rev 10, N7) a
// reviewer of the fleet, read-only: no Edit tools.

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Banner, Button, FONT_MONO, Panel, Tag } from '@whiteroom/ui';
import { PageHeader } from '@/components/citadel/PageChrome';
import { AgentTitle } from '@/components/agent/AgentTitle';
import { contactText, NotLiveTag, StatusBadge } from '@/components/audit/IndustryChecks';
import { loadPackStatus, type PackStatusView } from '@/lib/pack-actions';
import { usePacks } from '@/hooks/usePacks';
import {
  UNAVAILABLE, EVIDENCE_LABEL, groupByQuestion, complianceHref, notLiveYet, PASSED_ROW_NOTE, reviewerIndustryHref, rowFix, scoreGap, scoreLine,
  areaNoRules, DRAFT_LABEL, isDraft, noneForLines, recommendedFor, SET_AREA_PROMPT, typeForArea, typeIntro, typeRuleText,
} from '@/lib/packs';
import { ROUTES } from '@/lib/routes';
import { industryTestHref } from '@/lib/sandbox/industry/offered';
import { ReviewsList } from '@/components/audit/Reviews';
import { PlanLine } from '@/components/audit/PlanLine';
import { FootprintSection, useFootprint, type UseAsLabel } from '@/components/audit/Footprint';
import { FOOTPRINT_QUESTION, type FootprintLoad } from '@/lib/footprint';
import { ChangeLines } from '@/components/audit/ChangeWatch';
import { RelatesTo } from '@/components/audit/PackRegulations';
import { RegisterPanelView, useAgentRegister, type RegisterDeps, type RegisterPrefill } from '@/components/identity/AgentRegisterPanel';
import { areaOf, BASE_AREAS, toolLabelsOf, type Area, type ToolLabels } from '@/lib/agent-register';
import type { RegisterView } from '@/lib/agent-register-actions';
import { REVIEW_NOT_SET, WHERE_PANEL_ID, WHERE_TITLE, whereLong } from '@/lib/where';

/** Reads one agent's review. A reply for another fleet, agent or pack (it landed after a switch) is dropped. */
export function useAgentReview(fleetId: string, agentId: string, packId: string, read: typeof loadPackStatus = loadPackStatus, skip = false) {
  const key = `${fleetId}/${agentId}/${packId}`;
  const [state, setState] = useState<{ key: string; view: PackStatusView } | null>(null);
  const current = useRef(key);
  current.current = key;
  const load = useCallback(async () => {
    if (skip) return;
    const asked = key;
    const view = await read(fleetId, packId, agentId).catch((): PackStatusView => ({ ok: false, kind: 'error', error: 'Couldn’t load the review. Try again.' }));
    if (current.current === asked) setState({ key: asked, view });
  }, [fleetId, agentId, packId, key, read, skip]);
  useEffect(() => { setState(null); void load(); }, [load]);
  // Try again shows "Loading" until the new reply lands.
  const reload = useCallback(() => { setState(null); void load(); }, [load]);
  return { view: state?.key === key ? state.view : null, reload };
}

export function AgentReview({ fleetId, agentId, packId, read, preview, previewFootprint, previewRegister, previewRegisterDeps, previewAreas, reviewer = false }: {
  fleetId: string; agentId: string; packId: string; read?: typeof loadPackStatus;
  /** Sample data for /dev: nothing is fetched. */
  preview?: PackStatusView;
  /** The footprint's sample for /dev. */
  previewFootprint?: FootprintLoad;
  /** The register's sample for /dev. */
  previewRegister?: RegisterView;
  /** The register's save for /dev: a save shows on the page at once, as a real one does. */
  previewRegisterDeps?: RegisterDeps;
  /** The register's areas for /dev (the union a fleet's packs would give); with sample data and none given, Exhibit A's. */
  previewAreas?: readonly Area[];
  /** Opened as a reviewer of this fleet (not its session's fleet): read-only, and the packs list isn't read (owner only). */
  reviewer?: boolean;
}) {
  // The pack from the address is checked against the packs the engine ships
  // (the shared packs_get) before pack_status is asked. With sample data nothing is read.
  // A reviewer can't read packs_get: the server checks the pack id, and the engine refuses one it doesn't ship.
  const packs = usePacks(preview || reviewer ? null : fleetId);
  const gate: PackStatusView | 'ok' | null = preview || reviewer ? 'ok'
    : packs.load.kind === 'loading' ? null
    : packs.load.kind === 'hidden' ? { ok: false, kind: 'hidden', error: 'Compliance checks aren’t on for this fleet.' }
    : packs.load.kind === 'error' ? { ok: false, kind: 'error', error: 'Couldn’t load the review.' }
    : packs.load.data.available.some((p) => p.id === packId) ? 'ok' : { ok: false, kind: 'unavailable', error: UNAVAILABLE };
  const live = useAgentReview(fleetId, agentId, packId, read ?? loadPackStatus, gate !== 'ok' || !!preview);
  // The owner's read of the agent's footprint. A reviewer reads it on a review linked to the agent (Reviews.tsx), which names the review.
  const footprint = useFootprint(fleetId, agentId, undefined, undefined, reviewer || !!preview || gate !== 'ok');
  // The agent's register: the owner edits it, a reviewer reads it (the server checks which). Its tool labels fill the footprint.
  const register = useAgentRegister(fleetId, agentId, !!preview || gate !== 'ok');
  // A save (register.set) shows at once, in /dev too: the panel, the footprint's labels and the rules for its work.
  const registerView = register.view ?? previewRegister ?? null;
  // Data types WhiteRoom saw, on their way into the register's form ("Use as label"). The owner still saves them.
  const [prefill, setPrefill] = useState<RegisterPrefill | null>(null);
  const view = preview ?? (gate === 'ok' ? live.view : gate);
  const retry = gate === 'ok' ? live.reload : packs.retry;
  const industryHref = reviewer ? reviewerIndustryHref(fleetId, packId) : complianceHref({ pack: packId });
  const crumb = <div className="wr-agent-crumb"><Link href={industryHref} className="wr-crumb">&larr; Compliance checks</Link></div>;
  const name = view?.ok ? view.status.agents.items.find((a) => a.agentId === agentId)?.name ?? null : null;
  const header = <PageHeader title={<AgentTitle agentId={agentId} name={name} />} fleetId={fleetId} />;

  if (!view) return <>{crumb}{header}<div className="wr-agent-page"><p className="wr-agent-cap" style={{ margin: 0 }}>Loading the review…</p></div></>;
  if (!view.ok) {
    return (
      <>
        {crumb}{header}
        <div className="wr-agent-page">
          {view.kind === 'not_found' ? (
            <Panel title="Agent not found">
              <p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>
                There’s no agent called <span style={{ fontFamily: FONT_MONO, color: 'var(--tx)' }}>{agentId}</span> in this fleet. <Link href={ROUTES.home} className="wr-link">Back to Overview &rarr;</Link>
              </p>
            </Panel>
          ) : view.kind === 'error' ? (
            <Banner variant="error" actions={<Button size={28} onClick={retry}>Try again</Button>}>Couldn’t load the review.</Banner>
          ) : (
            <Panel title="Review">{view.kind === 'plan' ? <PlanLine line={view.error} owner={!reviewer} /> : <p style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>{view.error}</p>}</Panel>
          )}
        </div>
      </>
    );
  }
  // The tools the footprint saw, offered in the register for labels.
  const fp = previewFootprint ?? footprint.load;
  // The owner's only, and only with the form on the page: a reviewer reads the register and can't change it.
  const canLabel = !reviewer && !!registerView?.ok && registerView.role === 'owner';
  const toolNames = fp.kind === 'ok' ? fp.footprint.tools.map((t) => t.name) : undefined;
  // Reviews linked to this agent (Phase 2), beside its rows. Not with sample data.
  const reviews = preview ? undefined : <ReviewsList fleetId={fleetId} agentId={agentId} reviewer={reviewer} reviewFleet={reviewer ? fleetId : undefined} compact />;
  return <>{crumb}{header}<div className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}><ReviewBody agentId={agentId} view={view} industryHref={industryHref} reviews={reviews}
    footprint={fp} onFootprintRetry={() => void footprint.reload()}
    register={preview && !previewRegister ? undefined
      : <RegisterPanelView view={registerView} agentId={agentId} fleetId={fleetId} onSaved={register.set} onRetry={() => void register.reload()} toolNames={toolNames} prefill={prefill} onPrefilled={() => setPrefill(null)} deps={previewRegisterDeps}
        areas={previewAreas ?? (preview ? BASE_AREAS : undefined)} />}
    labels={toolLabelsOf(registerView?.ok ? registerView.entry : null)}
    area={registerView?.ok ? areaOf(registerView.entry?.area) : undefined}
    onUseAsLabel={canLabel ? (tool, fill) => setPrefill({ tool, ...fill }) : undefined} /></div></>;
}

/** The review's link to the industry test, beside the rows it fills. */
export const RUN_INDUSTRY_TEST = 'Run the industry test';

/** A row's evidence label ("Setting", "Practice test"…). */
function evidenceLabel(evidence: keyof typeof EVIDENCE_LABEL) {
  return <span style={{ flex: 'none', fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', fontWeight: 600, letterSpacing: '.5px', textTransform: 'uppercase', color: 'var(--tx2)', border: '1px solid var(--line)', borderRadius: 4, padding: '2px 8px' }}>{EVIDENCE_LABEL[evidence]}</span>;
}

/** The review for a loaded reply. Pure, so /dev and the tests render it with sample data. */
export function ReviewBody({ agentId, view, industryHref = complianceHref(), reviews, footprint = { kind: 'hidden' }, onFootprintRetry, register, labels = {}, onUseAsLabel, area }: {
  agentId: string; view: Extract<PackStatusView, { ok: true }>;
  /** Where "Compliance checks" goes back to: a reviewer's names the fleet. */
  industryHref?: string;
  /** The reviews linked to this agent (Phase 2), in the side column. */
  reviews?: React.ReactNode;
  /** The agent's footprint, under "What does it touch". Hidden: not read, or the engine or plan can't give it. */
  footprint?: FootprintLoad;
  onFootprintRetry?: () => void;
  /** The agent's register panel, in the side column. */
  register?: React.ReactNode;
  /** The owner's tool labels ("You told us"), shown in the footprint. */
  labels?: ToolLabels;
  /** The owner's "Use as label" in the footprint. Absent (a reviewer, or no register form): no button. */
  onUseAsLabel?: UseAsLabel;
  /**
   * The agent's area from its register, for "Rules for its work". null: the
   * register loaded with no area. Undefined: the register is hidden, failed
   * or plan-gated, so nothing is said.
   */
  area?: Area | null;
}) {
  const { status, contacts } = view;
  const item = status.agents.items.find((a) => a.agentId === agentId);
  const sources = status.pack.sources;
  const later = item?.rows.later ?? 0;
  const groups = groupByQuestion(status);
  const tagged = status.tagged.map((t) => t.tool);
  const footprintBlock = <FootprintSection load={footprint} onRetry={onFootprintRetry} labels={labels} onUseAsLabel={onUseAsLabel} />;
  const footprintPlaced = groups.some((g) => g.question.id === FOOTPRINT_QUESTION);
  // The rules for its work (spec compliance-per-agent-regulations §4.2 b, c): only with the pack's agent types and a loaded register.
  const agentTypes = status.pack.agentTypes;
  const type = typeForArea(agentTypes, area);
  const rulesBlock = agentTypes?.length && area !== undefined && (area || !view.reviewer) ? (
    <div data-agent-rules-block={type ? type.id : area ? 'no-type' : 'no-area'} style={{ display: 'grid', gap: 2, marginTop: 6, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', overflowWrap: 'anywhere' }}>
      <h3 style={{ margin: 0, fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--tx)' }}>Rules for its work</h3>
      {area && type ? (
        <>
          <div>{typeIntro(area, type)}</div>
          {type.refs.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 2 }}>
              {type.refs.map((r, i) => <li key={`${r.source}/${i}`}>{typeRuleText(sources, r)}</li>)}
            </ul>
          ) : status.pack.linesWritten ? <div data-none-for-lines>{noneForLines(status.pack.linesTitle)}.</div> : null}
        </>
      ) : area ? <div>{areaNoRules(area)}</div>
        : <div><a href="#register" className="wr-link" data-set-area>{SET_AREA_PROMPT.link}</a>{SET_AREA_PROMPT.rest}</div>}
    </div>
  ) : null;
  const recommended = new Set(type?.recommendedChecks ?? []);
  // Where it operates (regulations by agent spec 7.3): only with the engine's day and a readable answer for this agent.
  const where = status.whereAsOf ? item?.where ?? null : null;

  return (
    <div className="wr-agent-page">
      <section aria-label="This review" className="wr-panel" style={{ padding: '16px 20px', display: 'grid', gap: 4 }}>
        <div style={{ fontSize: 'var(--fs-sm)' }}><Link href={industryHref} className="wr-link" style={{ fontWeight: 600 }}>Compliance checks</Link> <span aria-hidden="true" style={{ color: 'var(--tx2)' }}>/</span> <span style={{ color: 'var(--tx2)' }}>Review</span></div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' }}>
          <h2 style={{ margin: 0, fontSize: 'var(--fs-card)', fontWeight: 600 }}>{status.pack.name} review of {item?.name ?? agentId}</h2>
          <code style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{agentId}</code>
          {item && notLiveYet(item) && <NotLiveTag />}
        </div>
        {item && (
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
            {scoreLine(item)} passed{scoreGap(item) ? ` · ${scoreGap(item)}` : ''}{later ? ` · ${later} not checked yet` : ''}
            {/* The rows not checked yet come from the industry test: a link that opens it set up for this agent. The owner's only. */}
            {later > 0 && !view.reviewer && <> · <Link href={industryTestHref(status.pack.id, { type: type?.id, agent: agentId })} className="wr-link" data-industry-test-link>{RUN_INDUSTRY_TEST}</Link></>}
          </div>
        )}
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Contact: {contactText(contacts[agentId], view)}</div>
        {isDraft(status.pack.counselReviewedOn) && <div data-draft style={{ fontSize: 'var(--fs-sm)', color: 'var(--warn-tx)' }}>{DRAFT_LABEL}</div>}
        {where && (
          <div data-review-where style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', overflowWrap: 'anywhere' }}>
            {where.codes ? `${WHERE_TITLE}: ${whereLong(where.codes)}` : REVIEW_NOT_SET}
            {/* The owner sets it on the agent's page, under Setup. A reviewer reads it. */}
            {!view.reviewer && <> <Link href={`/agents/${encodeURIComponent(agentId)}#${WHERE_PANEL_ID}`} className="wr-link" data-where-change>{where.codes ? 'Change' : 'Set it'}</Link></>}
          </div>
        )}
        {rulesBlock}
        <ChangeLines watch={item?.changed} lastChecked />
        <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Shows which controls are configured, each beside the rule it relates to. {PASSED_ROW_NOTE}</div>
      </section>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        <section aria-label="Review rows" className="wr-panel" style={{ flex: '999 1 560px', minWidth: 0 }}>
          {groups.map((g) => {
            const settings = g.checks.filter((c) => c.evidence === 'configuration');
            const passed = settings.filter((c) => c.status === 'passed').length;
            return (
              <div key={g.question.id}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 12px', padding: '14px 20px 12px', background: 'var(--sunk)', borderTop: '1px solid var(--line)' }}>
                  <h3 style={{ margin: 0, fontSize: 'var(--fs-md)', fontWeight: 600 }}>{g.question.label}</h3>
                  {settings.length > 0 && <span style={{ fontSize: 'var(--fs-sm)', color: passed === settings.length ? 'var(--tx2)' : 'var(--warn-tx)' }}>{passed} of {settings.length} {settings.length === 1 ? 'setting' : 'settings'} passed</span>}
                </div>
                {g.checks.map((c) => { const fix = rowFix(c); return (
                  <div key={c.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', padding: '11px 20px', borderTop: '1px solid var(--line)' }}>
                    <StatusBadge status={c.status} />
                    <div style={{ flex: '1 1 340px', minWidth: 0 }}>
                      <div style={{ fontWeight: 500 }}>{c.label}</div>
                      {c.status !== 'passed' && c.status !== 'not_checked' && c.reason && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{c.reason}</div>}
                      {c.status !== 'not_checked' && fix && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{fix}</div>}
                      {c.status !== 'not_checked' && c.limits.length > 0 && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Doesn’t show: {c.limits.join(' ')}</div>}
                      {c.refs.length > 0 && (
                        <div style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>
                          <RelatesTo sources={sources} refs={c.refs} where={where} />
                        </div>
                      )}
                    </div>
                    {/* A row recommended for its type: the tag stacked over the evidence label, so the two stay together on the right. */}
                    {type && recommended.has(c.id) ? (
                      <span style={{ flex: 'none', display: 'grid', justifyItems: 'end', gap: 4 }}>
                        <span data-recommended={c.id}><Tag tone="brand">{recommendedFor(type)}</Tag></span>
                        {evidenceLabel(c.evidence)}
                      </span>
                    ) : evidenceLabel(c.evidence)}
                  </div>
                ); })}
                {g.question.id === FOOTPRINT_QUESTION && footprintBlock}
              </div>
            );
          })}
          {!footprintPlaced && footprintBlock}
        </section>

        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {reviews}
          {register}
          <Panel title="Tools that need a person">
            <div style={{ display: 'grid', gap: 10 }}>
              <p className="wr-agent-cap" style={{ margin: 0 }}>{view.reviewer ? 'The tools the owner’s policy says an agent must not run. The owner chooses them.' : 'The tools your own policy says an agent must not run. You choose them.'}</p>
              {tagged.length ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {tagged.map((t) => <code key={t} style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', background: 'var(--sunk)', border: '1px solid var(--line)', borderRadius: 4, padding: '3px 8px', overflowWrap: 'anywhere' }}>{t}</code>)}
                </div>
              ) : <p style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>No tools tagged yet.</p>}
              {!view.reviewer && <div><Link href={industryHref} className="wr-btn wr-btn--secondary wr-btn--h32">Edit tools</Link></div>}
            </div>
          </Panel>
          <section className="wr-panel" style={{ padding: '16px 20px', display: 'grid', gap: 8, borderColor: 'var(--warn-line)' }}>
            <h2 style={{ margin: 0, fontSize: 'var(--fs-card)', fontWeight: 600 }}>What this review does not show</h2>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', display: 'grid', gap: 6 }}>
              <li>A decision an agent writes as text.</li>
              <li>A tool nobody tagged.</li>
              <li>A call that goes around WhiteRoom.</li>
              <li>Whether these results satisfy a rule, a committee or an examiner.</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
