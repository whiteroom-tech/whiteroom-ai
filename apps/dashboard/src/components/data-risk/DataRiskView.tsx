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
import { Banner, Button, DataTable, Panel, Skeleton, SkeletonCard, StatusPill, type Column, type PillTone } from '@whiteroom/ui';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { usePacks } from '@/hooks/usePacks';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { PageHeader } from '@/components/citadel/PageChrome';
import { PlanLine } from '@/components/audit/PlanLine';
import { FootprintSection } from '@/components/audit/Footprint';
import { contactText } from '@/components/audit/IndustryChecks';
import { useAgentRegister } from '@/components/identity/AgentRegisterPanel';
import { checkDataRiskAccess, type RegisterView } from '@/lib/agent-register-actions';
import { RISK_LABEL, riskInputsOf, toolLabelsOf, TOLD, type RiskRating } from '@/lib/agent-register';
import type { RiskAgent } from '@/lib/data-risk';
import {
  DATA_RISK_LEAD, DATA_RISK_PLAN_LINE, DATA_RISK_TITLE, dataRiskHref, DIFFERENT_THINGS, NEEDS_NEWER_SERVER_LINE, NO_AGENTS, NOT_RATED, ORDER_NOTE, orderRows, OWNER_ONLY_LINE,
  packChoice, ratingDiffers, REGISTER_UNREAD, REGISTERED_ONLY_NOT_OFFERED, REGISTERED_ONLY_OFF, REVIEWER_LINE, SEEN_USING_NOTE, seenUsingText, type PackChoice,
} from '@/lib/data-risk-view';
import { SAW, type FootprintLoad } from '@/lib/footprint';
import { reviewFleetOf, type PacksLoad } from '@/lib/packs';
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
  if (text === null) return <span className={styles.gapPlain} data-gap={gap.kind} aria-label="No gap named">—</span>;
  return <span className={hasGap(gap) ? styles.gapWarn : styles.gapPlain} data-gap={gap.kind}>{text}</span>;
}

type Row = { agent: RiskAgent; footprint: FootprintLoad; suggested: SuggestedRisk; level: SuggestedLevel; your: YourRisk; gap: Gap };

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
  const pack: PackChoice = packChoice(packs, fleetId);
  const d = useDataRisk({ fleetId, userId, pack, selectedParam, reads });
  const register = useAgentRegister(fleetId, d.selected, !d.registerOffered, readRegister);
  const { registerRead, footprintOf, yourRisk, selected } = d;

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
    const gap: Gap = d.registerOffered && your.kind === 'loading' && suggested.level !== 'checking' ? { kind: 'checking' } : gapOf(suggested, your.kind === 'ok' ? your.rating : null);
    return { agent, footprint, suggested, level: suggested.level, your, gap };
  };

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
  const rows = orderRows(d.page.rows.map(rowOf));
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

  return (
    <>
      <p className="wr-page-lead">{DATA_RISK_LEAD}</p>
      {list.source === 'registered' && <p className={styles.note} data-state={pack.kind === 'off' ? 'pack-off' : 'not-offered'}>{pack.kind === 'off' ? REGISTERED_ONLY_OFF : REGISTERED_ONLY_NOT_OFFERED}</p>}
      {d.olderEngine && <p className={styles.note} data-state="older-engine">{NEEDS_NEWER_SERVER_LINE}</p>}
      {(d.inputsFailed || d.summaryFailed) && <p className={styles.note} data-state="register-unread">{REGISTER_UNREAD}</p>}

      <DataTable caption="Agents" columns={columns} rows={rows} rowKey={(r) => r.agent.agentId} rowHeight={64}
        onOpen={(r) => onSelect(r.agent.agentId)} selectedKey={selected ?? undefined} empty={NO_AGENTS}
        footer={d.agents.length > 0 ? (
          <span className={styles.foot}>
            {d.page.pages > 1 && <>
              <span>{d.page.from.toLocaleString('en-US')}–{d.page.to.toLocaleString('en-US')} of {d.agents.length.toLocaleString('en-US')}</span>
              <Button size={28} disabled={d.page.page === 0} onClick={() => d.setPage(d.page.page - 1)}>Previous</Button>
              <Button size={28} disabled={d.page.page >= d.page.pages - 1} onClick={() => d.setPage(d.page.page + 1)}>Next</Button>
            </>}
            <span>{ORDER_NOTE}</span>
          </span>
        ) : undefined} />
      {d.agents.length > 0 && <p className={styles.note}>{SEEN_USING_NOTE}</p>}

      {sel && (
        <>
          <Panel>
            <div className={styles.why} data-why>
              <p className={styles.whyLead}>
                {sel.agent.name ? <strong style={{ fontWeight: 600 }}>{sel.agent.name}</strong> : <span className={styles.whyId}>{sel.agent.agentId}</span>}: suggested <strong style={{ fontWeight: 600 }}>{SUGGESTED_LABEL[sel.level]}</strong>
                {d.registerOffered && sel.your.kind === 'ok' && <> · your rating <strong style={{ fontWeight: 600 }}>{sel.your.rating ? RISK_LABEL[sel.your.rating] : NOT_RATED}</strong></>}
              </p>
              {sel.suggested.reason && <p className={styles.note} data-why-reason>Why: {sel.suggested.reason}</p>}
              {sel.your.kind === 'ok' && ratingDiffers(sel.level, sel.your.rating) && <p className={styles.note} data-why-differs>{DIFFERENT_THINGS}</p>}
            </div>
          </Panel>

          <div className={styles.two}>
            <div className={styles.col}>
              {selFootprint.kind === 'hidden' ? (
                <Panel title="Footprint"><p className={styles.note} data-state="no-footprint">{d.olderEngine ? 'The footprint needs a newer WhiteRoom server.' : 'The footprint isn’t available for this fleet.'}</p></Panel>
              ) : (
                <Panel bodyPadding={0}>
                  {selFootprint.kind !== 'error' && <div style={{ padding: '16px 20px 4px' }}><ToolsAskedFor load={selFootprint} role="owner" /></div>}
                  <div className={selFootprint.kind === 'error' ? styles.print : undefined}>
                    <FootprintSection load={selFootprint} onRetry={() => d.retryFootprint(sel.agent.agentId)} labels={labels} />
                  </div>
                </Panel>
              )}
            </div>
            {d.registerOffered && (
              <RegisterSummary view={register.view} fleetId={fleetId} agentId={sel.agent.agentId} toolNames={toolNames} onSaved={onSaved} onRetry={() => void register.reload()} deps={registerDeps} />
            )}
          </div>
        </>
      )}
    </>
  );
}

const shell = (fleetId: string | null | undefined, body: React.ReactNode, badge?: React.ReactNode) => (
  <div className="wr-runs-page">
    <PageHeader title={DATA_RISK_TITLE} fleetId={fleetId} badge={badge} />
    <div className="wr-page-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 24, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start' }}>{body}</div>
  </div>
);

/**
 * A fleet named in the address that isn't the one signed in to (a reviewer's
 * link, or a changed address). Nothing of it is read: the server says who the
 * viewer is to it, and the page says whose it is.
 */
export function OtherFleet({ fleetId, access = checkDataRiskAccess }: { fleetId: string; access?: typeof checkDataRiskAccess }) {
  const [state, setState] = useState<{ fleetId: string; kind: 'reviewer' | 'other' } | null>(null);
  const current = useRef(fleetId);
  current.current = fleetId;
  useEffect(() => {
    const asked = fleetId;
    void access(asked).then((a) => (!a.ok && a.kind === 'reviewer' ? 'reviewer' as const : 'other' as const), () => 'other' as const).then((kind) => {
      if (current.current === asked) setState({ fleetId: asked, kind });
    });
  }, [fleetId, access]);
  const kind = state?.fleetId === fleetId ? state.kind : null;
  return shell(fleetId, !kind ? <SkeletonCard label="Loading Data and Risk" height={120} />
    : <Panel title={DATA_RISK_TITLE}><p className={styles.line} data-state={kind === 'reviewer' ? 'reviewer' : 'hidden'}>{kind === 'reviewer' ? REVIEWER_LINE : OWNER_ONLY_LINE}</p></Panel>);
}

/** Data and Risk, the page. */
export function DataRiskView() {
  const auth = useFleetAuth();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { data: session } = useSession();
  const otherFleet = auth.status === 'checking' ? null : reviewFleetOf(search.get('fleet'), auth.fleetId);
  const fleetId = auth.status === 'authenticated' && !otherFleet ? auth.fleetId : null;
  const packs = usePacks(fleetId);
  if (otherFleet && auth.needs !== 'sign_in') return <OtherFleet fleetId={otherFleet} />;
  if (auth.status !== 'authenticated' || !fleetId) return <FleetLogin auth={auth} />;
  return shell(fleetId, (
    <DataRiskPage key={fleetId} fleetId={fleetId} userId={session?.user?.id ?? ''} packs={packs.load} onRetryPacks={packs.retry}
      selectedParam={search.get('agent')} onSelect={(agentId) => router.replace(dataRiskHref(pathname, search, agentId), { scroll: false })} />
  ));
}
