'use client';

// Data and Risk, at /data-risk (sidebar and Readiness spec Rev 8, section 8;
// UX spec D2 and D4): what each agent touches, the owner's own risk rating
// beside WhiteRoom's suggestion, and the gap between them. Owners only. The
// server checks the owner and the plan before anything is read; a reviewer,
// a Free fleet, packs off, packs not offered, an unread register and an
// older engine each get their own line.

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Banner, Button, DataTable, Pager, Panel, Skeleton, SkeletonCard, StatusPill, type Column, type PillTone } from '@whiteroom/ui';
import { useFleetAuth, type FleetAuthState } from '@/hooks/useFleetAuth';
import { AGENTS_PER_PAGE, inKeptOrder } from '@/lib/agent-paging';
import { usePacks } from '@/hooks/usePacks';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { PageHeader } from '@/components/citadel/PageChrome';
import { PlanLine } from '@/components/audit/PlanLine';
import { FootprintSection, type LabelFill } from '@/components/audit/Footprint';
import { contactText } from '@/components/audit/IndustryChecks';
import { useAgentRegister, type RegisterPrefill } from '@/components/identity/AgentRegisterPanel';
import { checkDataRiskAccess, type RegisterView } from '@/lib/agent-register-actions';
import { RISK_LABEL, riskInputsOf, toolLabelsOf, TOLD, type RiskRating } from '@/lib/agent-register';
import type { RiskAgent } from '@/lib/data-risk';
import {
  DATA_RISK_LEAD, DATA_RISK_PLAN_LINE, DATA_RISK_TITLE, dataRiskHref, DIFFERENT_THINGS, firstPick, FOOTPRINT_NEEDS_NEWER, footprintRow, needsNewerServerLine, NO_AGENTS, NOT_RATED, ORDER_NOTE, ORDER_NOTE_ALL, ORDER_NOTE_WAITING, orderRows, OWN_FLEET_LINE, OWNER_ONLY_LINE, pageSettled,
  packChoice, RATINGS_UNREAD, ratingDiffers, REGISTER_UNREAD, REGISTERED_ONLY_NOT_OFFERED, REGISTERED_ONLY_OFF, REVIEWER_LINE, SCROLL_NOTE, SEEN_USING_NOTE, seenUsingText, type PackChoice,
} from '@/lib/data-risk-view';
import { SAW, type FootprintLoad } from '@/lib/footprint';
import { reviewFleetOf, storedPackPick, type PacksLoad } from '@/lib/packs';
import { gapOf, gapText, hasGap, SUGGESTED_LABEL, suggestedRisk, type Gap, type RegisterRead, type SuggestedLevel, type SuggestedRisk } from '@/lib/suggested-risk';
import { DATA_RISK_READS, useDataRisk, type DataRiskReads, type YourRisk } from './useDataRisk';
import { RegisterSummary, YourRiskChip } from './RegisterSummary';
import { ToolsAskedFor } from './ToolsAskedFor';
import styles from './data-risk.module.css';

const SUGGESTED_TONE: Partial<Record<SuggestedLevel, PillTone>> = { high: 'bad', medium: 'warn', no_signs: 'ok' };

/** The suggestion: always the word. High, Medium and "No warning signs seen" carry a colour; the rest are plain. */
export function SuggestedChip({ level }: { level: SuggestedLevel }) {
  const tone = SUGGESTED_TONE[level];
  return tone ? <StatusPill label={SUGGESTED_LABEL[level]} tone={tone} /> : <span className={styles.plain}>{SUGGESTED_LABEL[level]}</span>;
}

/** The Gap column. A gap worth a look is amber and heavier; the rest are plain. Where the spec gives no words, a dash. */
export function GapCell({ gap }: { gap: Gap }) {
  if (gap.kind === 'checking') return <Skeleton width={90} />;
  const text = gapText(gap);
  if (text === null) return <span className={styles.gapPlain} data-gap={gap.kind} role="img" aria-label="No gap named">—</span>;
  return <span className={hasGap(gap) ? styles.gapWarn : styles.gapPlain} data-gap={gap.kind}>{text}</span>;
}

type Row = { agent: RiskAgent; footprint: FootprintLoad; suggested: SuggestedRisk; level: SuggestedLevel; reason: string | null; your: YourRisk; gap: Gap };

const head = (label: string, source?: string) => (
  <span className={styles.head}><span>{label}</span>{source && <span className={styles.source}>{source}</span>}</span>
);

type Deps = Parameters<typeof RegisterSummary>[0]['deps'];

/**
 * The page for one fleet the viewer is signed in to. `packs`: the shared
 * packs read, which says where the agent list comes from. `reads`,
 * `readRegister` and `registerDeps` are the preview's and the tests' stand-ins.
 */
export function DataRiskPage({ fleetId, userId, packs, onRetryPacks, selectedParam, onSelect, reads = DATA_RISK_READS, readRegister, registerDeps }: {
  fleetId: string; userId: string; packs: PacksLoad; onRetryPacks: () => void;
  selectedParam: string | null; onSelect: (agentId: string) => void;
  reads?: DataRiskReads; readRegister?: Parameters<typeof useAgentRegister>[3]; registerDeps?: Deps;
}) {
  const pack: PackChoice = packChoice(packs, fleetId, storedPackPick(fleetId));
  // The order the rows settled on, by the rows it covers: one page's, or the whole fleet's when it is read whole.
  // `pick`: the agent the detail opens on with none in the address (its first row with a gap, else its top row).
  const [kept, setKept] = useState<{ key: string; ids: string[]; pick: string | null } | null>(null);
  const d = useDataRisk({ fleetId, userId, pack, selectedParam, order: kept, pick: kept?.pick ?? null, reads });
  // With no agent in the address, the selected agent's register waits for the first settled order (which may move the
  // selection to its pick), so it is read once, for the agent the page lands on.
  const waitPick = !kept && !(selectedParam && d.agents.some((a) => a.agentId === selectedParam));
  const register = useAgentRegister(fleetId, d.selected, !d.registerOffered || waitPick, readRegister);
  const { registerRead, footprintOf, yourRisk, selected } = d;
  // The register's form, open for one agent at a time. Held here so the footprint's "Use as label" can open it.
  const [editing, setEditing] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<({ key: string } & RegisterPrefill) | null>(null);

  // The selected agent's answers come from its full register once that is read: it is the freshest after a save.
  const selectedRegister: RegisterRead | null = useMemo(() => {
    const v = register.view;
    if (!d.registerOffered || !v) return null;
    return v.ok ? { kind: 'ok', inputs: v.entry ? riskInputsOf(v.entry) : null } : { kind: 'failed' };
  }, [d.registerOffered, register.view]);
  const selectedRating: RiskRating | null | undefined = d.registerOffered && register.view?.ok ? register.view.entry?.riskRating ?? null : undefined;

  const rowOf = (agent: RiskAgent): Row => {
    const footprint = footprintOf(agent.agentId);
    const mine = agent.agentId === selected;
    const suggested = suggestedRisk(footprint, (mine && selectedRegister) || registerRead(agent.agentId));
    const your: YourRisk = mine && selectedRating !== undefined ? { kind: 'ok', rating: selectedRating } : yourRisk(agent.agentId);
    // While the rating is still being read, the Gap waits with it rather than guessing.
    // A rating that couldn't be read was never compared: High or Medium against it is "Not enough data".
    const named = suggested.level === 'high' || suggested.level === 'medium';
    const gap: Gap = d.registerOffered && your.kind === 'loading' && suggested.level !== 'checking' ? { kind: 'checking' }
      : d.registerOffered && your.kind === 'unread' && named ? { kind: 'not_enough' }
        : gapOf(suggested, your.kind === 'ok' ? your.rating : null);
    // An engine without the footprint: say so, not that a read failed.
    const reason = d.olderEngine && footprint.kind === 'hidden' && suggested.level === 'not_enough' ? FOOTPRINT_NEEDS_NEWER : suggested.reason;
    return { agent, footprint, suggested, level: suggested.level, reason, your, gap };
  };

  // The rows keep name order while any of them is loading. Rev 8's order
  // (gap first) is applied once, when they have settled, and then kept:
  // no row moves again until the page, the pack or the fleet changes.
  // A fleet read whole settles and is ordered as one list, across its pages.
  const pageRows = d.page.rows.map(rowOf);
  // Both by name: the page's rows as the hook cut them, or the whole fleet's.
  const orderedRows = d.wholeFleet ? d.agents.map(rowOf) : pageRows;
  const pageKey = d.wholeFleet ? d.orderKey : `${fleetId}\u0000${pack.kind === 'on' ? pack.packId : pack.kind}\u0000${orderedRows.map((r) => r.agent.agentId).join('\u0000')}`;
  const settled = !!d.list && orderedRows.length > 0 && pageSettled(orderedRows);
  const settledRows = settled ? orderRows(orderedRows) : null;
  const settledIds = settledRows ? settledRows.map((r) => r.agent.agentId).join('\u0000') : null;
  const settledPick = settledRows ? firstPick(settledRows) : null;
  useEffect(() => {
    if (settledIds === null) return;
    // Worked out once per order, so the detail moves at most once, when the order lands; never after a pick (the address wins).
    setKept((k) => (k?.key === pageKey ? k : { key: pageKey, ids: settledIds.split('\u0000'), pick: settledPick }));
  }, [pageKey, settledIds, settledPick]);

  if (pack.kind === 'error') {
    return <Banner variant="error" actions={<Button size={28} onClick={onRetryPacks}>Try again</Button>}>Couldn’t load Data and Risk.</Banner>;
  }
  const load = d.agentsLoad;
  if (pack.kind === 'wait' || !load) return <SkeletonCard label="Loading Data and Risk" height={320} />;
  if (load.kind === 'reviewer') return <Panel title={DATA_RISK_TITLE}><p className={styles.line} data-state="reviewer">{REVIEWER_LINE}</p></Panel>;
  if (load.kind === 'plan') return <Panel title={DATA_RISK_TITLE}><div data-state="plan"><PlanLine line={DATA_RISK_PLAN_LINE} owner /></div></Panel>;
  if (load.kind === 'hidden') return <Panel title={DATA_RISK_TITLE}><p className={styles.line} data-state="hidden">{OWNER_ONLY_LINE}</p></Panel>;
  if (load.kind === 'error' || !d.list) {
    return <Banner variant="error" actions={<Button size={28} onClick={d.retryAgents}>Try again</Button>}>Couldn’t load the agents.</Banner>;
  }

  const list = d.list;
  // A fleet read whole is already in its kept order (the hook cuts the page from it).
  const rows = d.wholeFleet || d.orderApplied ? pageRows : inKeptOrder(pageRows, kept?.key === pageKey ? kept.ids : null, (r) => r.agent.agentId);
  const selectedAgent = d.agents.find((a) => a.agentId === selected) ?? null;
  const sel = selectedAgent ? rows.find((r) => r.agent.agentId === selected) ?? rowOf(selectedAgent) : null;
  const contacts = list.source === 'checks' ? list : null;

  const columns: Column<Row>[] = [
    {
      key: 'agent', header: 'Agent', width: 'minmax(190px, 1.3fr)', render: ({ agent }) => (
        <span className={styles.agent}>
          {agent.name ? <><span className={styles.name}>{agent.name}</span><span className={styles.id}>{agent.agentId}</span></> : <span className={styles.idOnly}>{agent.agentId}</span>}
        </span>
      ),
    },
    {
      key: 'owner', header: 'Owner', width: 'minmax(130px, .9fr)',
      // With no status read there are no contacts to name: "Not checked", as the contact text says today.
      render: ({ agent }) => <span className={styles.cell}>{contactText(contacts?.contacts[agent.agentId], contacts ?? { contactsPartial: false, contactsUnread: true })}</span>,
    },
    ...(d.registerOffered ? [{
      key: 'your', header: head('Your risk', TOLD), width: '128px',
      render: ({ your }: Row) => (your.kind === 'loading' ? <Skeleton width={70} /> : your.kind === 'unread' ? <span className={styles.plain}>Not read</span> : <YourRiskChip rating={your.rating} />),
    }] : []),
    { key: 'suggested', header: head('Suggested risk', SAW), width: 'minmax(190px, 1fr)', render: ({ level }) => <span data-suggested={level}><SuggestedChip level={level} /></span> },
    {
      key: 'seen', header: head('Seen using', SAW), width: 'minmax(210px, 1.3fr)',
      render: ({ footprint }) => { const t = seenUsingText(footprint); return t === null ? <Skeleton width={150} /> : <span className={styles.cell} data-seen>{t}</span>; },
    },
    { key: 'gap', header: 'Gap', width: 'minmax(160px, 1fr)', render: ({ gap }) => <GapCell gap={gap} /> },
  ];

  const selFootprint = sel?.footprint ?? { kind: 'hidden' as const };
  const toolNames = selFootprint.kind === 'ok' ? selFootprint.footprint.tools.map((t) => t.name) : undefined;
  const labels = register.view?.ok ? toolLabelsOf(register.view.entry) : undefined;
  const onSaved = (view: RegisterView) => { register.set(view); d.registerSaved(); };
  const editKey = sel ? `${fleetId}/${sel.agent.agentId}` : null;
  // Only for the owner, and only where the register is offered: otherwise there is no form to open.
  const canLabel = d.registerOffered && !!register.view?.ok && register.view.role === 'owner' && !!editKey;
  const onUseAsLabel = canLabel ? (tool: string, fill: LabelFill) => { setEditing(editKey); setPrefill({ key: editKey, tool, ...fill }); } : undefined;

  return (
    <>
      <p className="wr-page-lead">{DATA_RISK_LEAD}</p>
      {list.source === 'registered' && <p className={styles.note} data-state={pack.kind === 'off' ? 'pack-off' : 'not-offered'}>{pack.kind === 'off' ? REGISTERED_ONLY_OFF : REGISTERED_ONLY_NOT_OFFERED}</p>}
      {d.olderEngine && <p className={styles.note} data-state="older-engine">{needsNewerServerLine(d.registerOffered)}</p>}
      {d.inputsFailed ? <p className={styles.note} data-state="register-unread">{REGISTER_UNREAD}</p>
        : d.summaryFailed && <p className={styles.note} data-state="ratings-unread">{RATINGS_UNREAD}</p>}

      <div className={d.registerOffered ? styles.tableRated : styles.tableUnrated} data-ordered={(d.wholeFleet || d.orderApplied ? d.orderApplied : kept?.key === pageKey) ? 'settled' : 'by-name'}>
      <DataTable caption="Agents" columns={columns} rows={rows} rowKey={(r) => r.agent.agentId} rowHeight={64}
        onOpen={(r) => onSelect(r.agent.agentId)} selectedKey={selected ?? undefined} empty={NO_AGENTS}
        footer={d.agents.length > 0 ? (
          <div className={styles.foot}>
            <Pager label="Agents" one="agent" per={AGENTS_PER_PAGE} page={d.page.page} total={d.agents.length} onPage={d.setPage} />
            <span>{(d.wholeFleet || d.orderApplied) && d.page.pages > 1 ? (d.orderApplied ? ORDER_NOTE_ALL : ORDER_NOTE_WAITING) : ORDER_NOTE}</span>
          </div>
        ) : undefined} />
      </div>
      {d.agents.length > 0 && <p className={`${styles.note} ${styles.phoneOnly}`}>{d.registerOffered ? SCROLL_NOTE : SCROLL_NOTE.replace(', Your risk', '')}</p>}
      {d.agents.length > 0 && <p className={styles.note}>{SEEN_USING_NOTE}</p>}

      {sel && (
        <>
          <Panel>
            <div className={styles.why} data-why>
              <p className={styles.whyLead}>
                {sel.agent.name ? <strong style={{ fontWeight: 600 }}>{sel.agent.name}</strong> : <span className={styles.whyId}>{sel.agent.agentId}</span>}: suggested <strong style={{ fontWeight: 600 }}>{SUGGESTED_LABEL[sel.level]}</strong>
                {d.registerOffered && sel.your.kind === 'ok' && <> · your rating <strong style={{ fontWeight: 600 }}>{sel.your.rating ? RISK_LABEL[sel.your.rating] : NOT_RATED}</strong></>}
              </p>
              {sel.reason && <p className={styles.note} data-why-reason>Why: {sel.reason}</p>}
              {sel.your.kind === 'ok' && ratingDiffers(sel.level, sel.your.rating) && <p className={styles.note} data-why-differs>{DIFFERENT_THINGS}</p>}
            </div>
          </Panel>

          <div className={styles.two}>
            <div className={styles.col}>
              {selFootprint.kind === 'hidden' ? (
                <Panel title="Footprint"><p className={styles.note} data-state="no-footprint">{d.olderEngine ? FOOTPRINT_NEEDS_NEWER : selFootprint.unsupportedId ? 'The footprint isn’t available for this agent id.' : 'The footprint isn’t available for this fleet.'}</p></Panel>
              ) : (
                <Panel bodyPadding={0}>
                  {selFootprint.kind !== 'error' && <div style={{ padding: '16px 20px 4px' }}><ToolsAskedFor load={selFootprint} role="owner" /></div>}
                  <div className={selFootprint.kind === 'error' ? styles.print : undefined}>
                    {/* A closed row that opens by itself when something in it needs a look; each agent starts afresh. */}
                    <FootprintSection key={sel.agent.agentId} load={selFootprint} onRetry={() => d.retryFootprint(sel.agent.agentId)} labels={labels} onUseAsLabel={onUseAsLabel}
                      row={{ ...footprintRow(selFootprint), first: selFootprint.kind === 'error' }} />
                  </div>
                </Panel>
              )}
            </div>
            {d.registerOffered && (
              <RegisterSummary view={register.view} fleetId={fleetId} agentId={sel.agent.agentId} toolNames={toolNames} onSaved={onSaved} onRetry={() => void register.reload()} deps={registerDeps}
                editing={editing === editKey} onEditing={(open) => { setEditing(open ? editKey : null); setPrefill(null); }}
                prefill={prefill && prefill.key === editKey ? prefill : null} onPrefilled={() => setPrefill(null)} />
            )}
          </div>
        </>
      )}
    </>
  );
}

/** The page's frame: its header and scrolling body. The preview uses it too. */
export function DataRiskShell({ fleetId, children }: { fleetId: string | null | undefined; children: React.ReactNode }) {
  return (
    <div className="wr-runs-page">
      <PageHeader title={DATA_RISK_TITLE} fleetId={fleetId} />
      <div className="wr-page-body wr-page-body--pad" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>{children}</div>
    </div>
  );
}

/**
 * A fleet named in the address that isn't the one signed in to (a reviewer's
 * link, the owner's own link before they open the fleet, or a changed
 * address). Nothing of it is read: the server says who the viewer is to it.
 * A reviewer gets their line. Anyone else with no fleet open gets the fleet
 * login, as on other pages; with another fleet open, a line saying whose it is.
 */
export function OtherFleet({ fleetId, auth, access = checkDataRiskAccess }: { fleetId: string; auth?: FleetAuthState; access?: typeof checkDataRiskAccess }) {
  const [state, setState] = useState<{ fleetId: string; kind: 'reviewer' | 'own' | 'other' } | null>(null);
  const current = useRef(fleetId);
  current.current = fleetId;
  useEffect(() => {
    const asked = fleetId;
    let live = true;
    // The owner on a paid plan or a Free one: theirs either way, and not open here.
    void access(asked).then((a) => (a.ok || a.kind === 'plan' ? 'own' as const : a.kind === 'reviewer' ? 'reviewer' as const : 'other' as const), () => 'other' as const).then((kind) => {
      if (live && current.current === asked) setState({ fleetId: asked, kind });
    });
    return () => { live = false; };
  }, [fleetId, access]);
  const kind = state?.fleetId === fleetId ? state.kind : null;
  if (kind && kind !== 'reviewer' && auth && auth.status !== 'authenticated') return <FleetLogin auth={auth} />;
  return (
    <DataRiskShell fleetId={fleetId}>
      {!kind ? <SkeletonCard label="Loading Data and Risk" height={120} />
        : <Panel title={DATA_RISK_TITLE}><p className={styles.line} data-state={kind === 'reviewer' ? 'reviewer' : kind === 'own' ? 'own-fleet' : 'hidden'}>{kind === 'reviewer' ? REVIEWER_LINE : kind === 'own' ? OWN_FLEET_LINE : OWNER_ONLY_LINE}</p></Panel>}
    </DataRiskShell>
  );
}

/** Data and Risk, the page. */
export function DataRiskView() {
  const auth = useFleetAuth();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { data: session, status: sessionStatus } = useSession();
  const otherFleet = auth.status === 'checking' ? null : reviewFleetOf(search.get('fleet'), auth.fleetId);
  const fleetId = auth.status === 'authenticated' && !otherFleet ? auth.fleetId : null;
  const packs = usePacks(fleetId);
  if (otherFleet && auth.needs !== 'sign_in') return <OtherFleet fleetId={otherFleet} auth={auth} />;
  if (auth.status !== 'authenticated' || !fleetId) return <FleetLogin auth={auth} />;
  // Every read is keyed by the signed-in user. Until the session is known nothing is asked,
  // so the reads go out once, not once for "nobody" and again for the user.
  if (sessionStatus === 'loading') return <DataRiskShell fleetId={fleetId}><SkeletonCard label="Loading Data and Risk" height={320} /></DataRiskShell>;
  return (
    <DataRiskShell fleetId={fleetId}>
      <DataRiskPage key={fleetId} fleetId={fleetId} userId={session?.user?.id ?? ''} packs={packs.load} onRetryPacks={packs.retry}
        selectedParam={search.get('agent')} onSelect={(agentId) => router.replace(dataRiskHref(pathname, search, agentId), { scroll: false })} />
    </DataRiskShell>
  );
}
