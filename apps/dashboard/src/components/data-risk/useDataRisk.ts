'use client';

// Data and Risk's reads (sidebar and Readiness spec Rev 8, section 8.5), in
// one hook so the page and its preview run the same loading:
// 1. the agent list, after the server's owner and plan check;
// 2. the fleet register summary ("Your risk") and the risk inputs for the visible rows;
// 3. footprints from one shared queue: the selected agent first, then the
//    visible rows, two at a time, never more than a page of them.
// Every reply carries the view it was asked for (user, fleet, pack). One for
// a view the page has left is dropped, and a new fleet starts empty.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { checkDataRiskAccess, loadFleetRegisterSummary, loadRiskInputs, type RegisterSummaryView, type RiskInputsView } from '@/lib/agent-register-actions';
import { pageOf } from '@whiteroom/ui/paging';
import { AGENTS_PER_PAGE, inKeptOrder } from '@/lib/agent-paging';
import { isRegisterAgentId, RISK_INPUTS_MAX, type RiskInputs, type RiskRating } from '@/lib/agent-register';
import { loadRiskAgents, type RiskAgent, type RiskAgentReads, type RiskAgentsLoad } from '@/lib/data-risk';
import { byName, pageOfAgent, type PackChoice } from '@/lib/data-risk-view';
import { loadPackStatus } from '@/lib/pack-actions';
import { sharedPackStatus } from '@/lib/pack-status-shared';
import type { FootprintLoad } from '@/lib/footprint';
import { footprintLoadPlan, keepsFootprintReply, nextFootprintLoads, type RegisterRead } from '@/lib/suggested-risk';
import { agentFootprint, agentNamesGet, fleetReport, isUnknownAction } from '@/lib/whiteroom/client';
import type { AgentFootprint } from '@/lib/whiteroom/types';
import { footprintLoadOf } from '@/components/audit/Footprint';

export interface DataRiskReads extends RiskAgentReads {
  riskInputs: (fleetId: string, agentIds: string[]) => Promise<RiskInputsView>;
  summary: (fleetId: string) => Promise<RegisterSummaryView>;
  /** The owner's footprint read: no review is named. */
  footprint: (fleetId: string, agentId: string) => Promise<AgentFootprint>;
}

/** The page's real reads. The access check is the server's (checkDataRiskAccess). */
export const DATA_RISK_READS: DataRiskReads = {
  access: checkDataRiskAccess,
  loadPackStatus: (fleetId, packId) => loadPackStatus(fleetId, packId),
  fleetReport: (fleetId) => fleetReport(fleetId),
  agentNamesGet: (fleetId) => agentNamesGet(fleetId),
  riskInputs: loadRiskInputs,
  summary: loadFleetRegisterSummary,
  footprint: (fleetId, agentId) => agentFootprint(fleetId, agentId),
};

/** What the "Your risk" column reads for one agent. `unread`: the summary read failed. */
export type YourRisk = { kind: 'loading' } | { kind: 'unread' } | { kind: 'ok'; rating: RiskRating | null };

type Keyed<T> = { key: string; value: T } | null;
/** Reads in flight, across views: one for a view the page has left still takes a place until the engine answers. */
type Flight = { scope: string; agentId: string };

export function useDataRisk({ fleetId, userId, pack, selectedParam, order = null, reads = DATA_RISK_READS }: {
  fleetId: string;
  /** The signed-in user, so a reply for another session is dropped. */
  userId: string;
  pack: PackChoice;
  /** The address's `agent`, or null. */
  selectedParam: string | null;
  /**
   * A fleet read whole (`wholeFleet`): the gap-first order the page settled on (agent ids), with the `orderKey` it was
   * worked out for. An order for another fleet, pack or agent list is not used.
   */
  order?: { key: string; ids: readonly string[] } | null;
  reads?: DataRiskReads;
}) {
  const packKey = pack.kind === 'on' ? `on:${pack.packId}` : pack.kind;
  const scope = `${userId}\u0000${fleetId}\u0000${packKey}`;
  const scopeNow = useRef(scope);
  scopeNow.current = scope;
  // A reply that lands after the page has gone is dropped, and starts nothing.
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const ready = pack.kind === 'on' || pack.kind === 'off' || pack.kind === 'not_offered';

  // 1. The agent list.
  const [agentsState, setAgents] = useState<Keyed<RiskAgentsLoad>>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ready) return;
    const asked = scope;
    // The status read is the one Overview and Compliance checks share (lib/pack-status-shared.ts). Once Try again has been used it asks the server.
    const sharing: DataRiskReads = { ...reads, loadPackStatus: (f, p) => sharedPackStatus(f, p, 'owner', 0, () => reads.loadPackStatus(f, p), attempt > 0) };
    void loadRiskAgents(fleetId, pack.kind === 'on' ? pack.packId : null, sharing).catch((): RiskAgentsLoad => ({ kind: 'error' })).then((value) => {
      if (alive.current && scopeNow.current === asked) setAgents({ key: asked, value });
    });
    // `pack` is covered by `scope`.
  }, [scope, ready, fleetId, reads, attempt]);
  const agentsLoad = agentsState?.key === scope ? agentsState.value : null;
  const list = agentsLoad?.kind === 'ok' && agentsLoad.fleetId === fleetId ? agentsLoad : null;
  const agents = useMemo<RiskAgent[]>(() => (list ? byName(list.agents) : []), [list]);
  /** The register is read only when the list comes from the status read (section 8.6). */
  const registerOffered = list?.source === 'checks';

  // The page: the one holding the address's agent on first load, then the viewer's choice.
  const [pageState, setPage] = useState<Keyed<number>>(null);
  // A fleet no bigger than one risk inputs read is read whole, once: its gap-first order then runs across
  // every page, so a gap is never left on a later page. A bigger fleet is read and ordered a page at a time.
  const wholeFleet = agents.length > 0 && agents.length <= RISK_INPUTS_MAX;
  const orderKey = `${scope}\u0000${agents.map((a) => a.agentId).join('\u0000')}`;
  // The settled order is put in use only while page 1 is shown, so rows on a later page are never swapped under the
  // viewer: one who has paged on gets it on coming back to page 1. With an agent in the address, it waits while it
  // would take that agent off page 1: the linked agent stays in view and no page moves under the reader.
  // The order in use outlives a change in the fleet: rows still there keep their place, a removed agent drops out and a
  // new one goes last, until a fresh settled order is put in use on page 1. A fleet that grows past one read's cap goes
  // over to a page at a time only on page 1 (or on a reload), so page 2 never changes under the viewer.
  const [used, setUsed] = useState<Keyed<readonly string[]>>(null);
  const usedIds = used?.key === scope ? used.value : null;
  const listed = useMemo(() => (usedIds ? inKeptOrder(agents, usedIds, (a) => a.agentId) : agents), [agents, usedIds]);
  const page = pageOf(listed, pageState?.key === scope ? pageState.value : pageOfAgent(listed, selectedParam), AGENTS_PER_PAGE);
  const wanted = wholeFleet && order?.key === orderKey ? order.ids : null;
  const linked = selectedParam && agents.some((a) => a.agentId === selectedParam) ? selectedParam : null;
  const keepsLinked = (ids: readonly string[]) => !linked || ids.indexOf(linked) < AGENTS_PER_PAGE;
  if (!wholeFleet && usedIds && page.page === 0) setUsed(null);
  else if (wanted && wanted !== usedIds && page.page === 0 && keepsLinked(wanted)) {
    setUsed({ key: scope, value: wanted });
    // Page 1 stays page 1, even if the address's agent moves to another page with the new order.
    if (pageState?.key !== scope) setPage({ key: scope, value: 0 });
  }
  // The rows read: the page's, or the whole fleet's (by name, so a new order never reads anything again).
  const readAgents = wholeFleet ? agents : page.rows;
  const visibleKey = readAgents.map((a) => a.agentId).join('\u0000');
  const visibleIds = useMemo(() => (visibleKey ? visibleKey.split('\u0000') : []), [visibleKey]);
  // Selected: the address's agent, else a row on the page shown, so the panels always have an agent to show: the
  // page's first by name while it is on the page (so the order landing doesn't change it), else the page's first row.
  // An id the list doesn't hold (an old link) is never read.
  const byNameFirst = pageOf(agents, page.page, AGENTS_PER_PAGE).rows[0]?.agentId;
  const firstRow = (page.rows.some((a) => a.agentId === byNameFirst) ? byNameFirst : page.rows[0]?.agentId) ?? null;
  const selected = selectedParam && agents.some((a) => a.agentId === selectedParam) ? selectedParam : firstRow;

  // 2. The register summary (once per view) and the risk inputs (once per page). Read again after a register save.
  const [saves, setSaves] = useState(0);
  const [summaryState, setSummary] = useState<Keyed<RegisterSummaryView>>(null);
  const summaryKey = `${scope}\u0000${saves}`;
  // The newest read asked for. A save starts a new one: an older read that answers late is dropped, so it can't put back old ratings.
  const summaryNow = useRef(summaryKey);
  summaryNow.current = summaryKey;
  useEffect(() => {
    if (!registerOffered) return;
    const asked = scope;
    const key = summaryKey;
    void reads.summary(fleetId).catch((): RegisterSummaryView => ({ ok: false, kind: 'error', error: '' })).then((value) => {
      if (alive.current && scopeNow.current === asked && summaryNow.current === key) setSummary({ key, value });
    });
  }, [registerOffered, scope, summaryKey, fleetId, reads]);
  // After a save the last summary stays on screen until the new one lands.
  const summary = summaryState?.key.startsWith(`${scope}\u0000`) ? summaryState.value : null;

  const [inputsState, setInputs] = useState<Keyed<RiskInputsView>>(null);
  const inputsKey = `${scope}\u0000${visibleKey}`;
  // The newest read asked for: this page, after this many saves. Kept apart from the state's key, so the last answers stay on screen while a re-read is out.
  const inputsRead = `${inputsKey}\u0000${saves}`;
  const inputsNow = useRef(inputsRead);
  inputsNow.current = inputsRead;
  useEffect(() => {
    if (!registerOffered || !visibleKey) return;
    const asked = inputsKey;
    const read = inputsRead;
    // One call per page: only ids the register can hold are sent.
    void reads.riskInputs(fleetId, visibleKey.split('\u0000').filter(isRegisterAgentId)).catch((): RiskInputsView => ({ ok: false, kind: 'error', error: '' })).then((value) => {
      if (alive.current && inputsNow.current === read) setInputs({ key: asked, value });
    });
  }, [registerOffered, inputsKey, inputsRead, visibleKey, fleetId, reads]);
  const inputs = inputsState?.key === inputsKey ? inputsState.value : null;
  const inputsFor = useMemo(() => {
    const rows = inputs?.ok && inputs.fleetId === fleetId ? inputs.inputs : null;
    return rows ? new Map<string, RiskInputs>(rows.map(({ agentId, ...rest }) => [agentId, rest])) : null;
  }, [inputs, fleetId]);

  const registerRead = useCallback((agentId: string): RegisterRead => {
    if (!registerOffered) return { kind: 'not_offered' };
    if (!inputs) return { kind: 'loading' };
    // A reply for another fleet is a failed read, never shown.
    if (!inputsFor) return { kind: 'failed' };
    return { kind: 'ok', inputs: inputsFor.get(agentId) ?? null };
  }, [registerOffered, inputs, inputsFor]);

  const ratings = useMemo(() => (summary?.ok && summary.fleetId === fleetId ? new Map(summary.rows.map((r) => [r.agentId, r.riskRating])) : null), [summary, fleetId]);
  const yourRisk = useCallback((agentId: string): YourRisk => {
    if (!summary) return { kind: 'loading' };
    return ratings ? { kind: 'ok', rating: ratings.get(agentId) ?? null } : { kind: 'unread' };
  }, [summary, ratings]);

  // 3. Footprints, from one queue.
  const [prints, setPrints] = useState<{ key: string; byAgent: Record<string, FootprintLoad>; olderEngine: boolean }>({ key: scope, byAgent: {}, olderEngine: false });
  const printsNow = prints.key === scope ? prints : { key: scope, byAgent: {} as Record<string, FootprintLoad>, olderEngine: false };
  const flights = useRef<Flight[]>([]);
  const [tick, setTick] = useState(0);
  const view = useRef({ userId, fleetId, selected, visible: visibleIds });
  view.current = { userId, fleetId, selected, visible: visibleIds };

  useEffect(() => {
    if (!list || printsNow.olderEngine) return;
    const settled = Object.keys(printsNow.byAgent).filter((id) => printsNow.byAgent[id].kind !== 'loading');
    const plan = footprintLoadPlan({ selected, visible: visibleIds, settled });
    const starting = nextFootprintLoads(plan, { inFlight: flights.current.map((f) => f.agentId), settled });
    for (const agentId of starting) {
      const flight: Flight = { scope, agentId };
      flights.current.push(flight);
      const asked = { userId, fleetId, agentId };
      void reads.footprint(fleetId, agentId).then(
        (footprint): { load: FootprintLoad; older: boolean } => ({
          // The reply must name the fleet and agent asked for.
          load: footprint.fleetId === fleetId && footprint.agentId === agentId ? { kind: 'ok', footprint } : { kind: 'error' }, older: false,
        }),
        (e): { load: FootprintLoad; older: boolean } => ({ load: footprintLoadOf(e), older: isUnknownAction(e) }),
      ).then(({ load, older }) => {
        flights.current = flights.current.filter((f) => f !== flight);
        if (!alive.current) return;
        // A reply for an old fleet, agent or session is dropped; its place in the queue is free again either way.
        if (scopeNow.current === flight.scope && keepsFootprintReply(asked, view.current)) {
          setPrints((p) => {
            const base = p.key === flight.scope ? p : { key: flight.scope, byAgent: {}, olderEngine: false };
            return { key: base.key, byAgent: { ...base.byAgent, [agentId]: load }, olderEngine: base.olderEngine || older };
          });
        }
        setTick((t) => t + 1);
      });
    }
    // `tick` re-runs this as each read ends, so the next one starts.
  }, [list, scope, selected, visibleKey, printsNow, tick, reads]);

  const footprintOf = useCallback((agentId: string): FootprintLoad => {
    // An engine without the footprint: no row waits on a read that can't come.
    if (printsNow.olderEngine) return { kind: 'hidden' };
    return printsNow.byAgent[agentId] ?? { kind: 'loading' };
  }, [printsNow]);

  /** Try again for one agent's footprint: it goes back in the queue. */
  const retryFootprint = useCallback((agentId: string) => {
    setPrints((p) => {
      if (p.key !== scopeNow.current) return p;
      const { [agentId]: _dropped, ...rest } = p.byAgent;
      void _dropped;
      return { ...p, byAgent: rest };
    });
  }, []);

  return {
    /** Null while the access check and the list are out. */
    agentsLoad,
    list,
    agents,
    /** Read whole and ordered across every page (a fleet within one read's cap); otherwise a page at a time. */
    wholeFleet,
    /** What an order for the whole fleet is kept under: the view and its agents, by name. */
    orderKey,
    /** The whole fleet's gap-first order is in use (it waits for page 1, and stays across a change in the fleet until then). */
    orderApplied: !!usedIds,
    page,
    setPage: useCallback((p: number) => setPage({ key: scopeNow.current, value: p }), []),
    selected,
    registerOffered,
    /** The risk inputs read failed (not: no entry). */
    inputsFailed: registerOffered && !!inputs && !inputsFor,
    summaryFailed: registerOffered && !!summary && !ratings,
    registerRead,
    yourRisk,
    footprintOf,
    olderEngine: printsNow.olderEngine,
    retryFootprint,
    retryAgents: useCallback(() => { setAgents(null); setAttempt((a) => a + 1); }, []),
    /** After a register save: the summary and the risk inputs are read again. */
    registerSaved: useCallback(() => setSaves((s) => s + 1), []),
  };
}

export type DataRisk = ReturnType<typeof useDataRisk>;
