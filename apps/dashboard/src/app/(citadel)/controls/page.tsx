"use client";

// Controls (Dashboard polish spec 5.1): two compact tiles on top (rules by
// mode now, rule matches in the last 7 days), the fleet's settings in one card,
// Suggestions, the rules for all agents (each row: kind, condition, 7-day
// count, mode), then closed rows that each say their value in one line. The
// editor is a card on the right. Nothing reaches the engine until Save; every
// change ends in a toast with Undo.

import { RecentChanges } from "./_components/RecentChanges";
import { Disclosure } from "@/components/agent/Disclosure";
import { undoFor, type Undo } from "@/lib/rule-history";
import { MODE_LABEL, modeTagText } from '@/lib/vocab';
import { Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Banner, Button, Disclosure as Row, FONT_MONO, Icon, Toast } from "@whiteroom/ui";
import { plural } from "@/lib/format";
import { LiveStatus, PageHeader } from "@/components/citadel/PageChrome";
import { SuggestionDraft } from "./_components/SuggestionDraft";
import { RuleEditor, type SeenState } from "./_components/RuleEditor";
import { RouteByAgent, RouteSwitch } from "./_components/RouteSwitch";
import { agentsAdded, planCounts, ROUTE_BY_AGENT, switchMode, switchSteps } from "@/lib/route-switch";
import { AddRuleDialog } from "./_components/AddRuleDialog";
import { RuleCategory } from "./_components/RuleCategory";
import { ChoiceDialog } from "./_components/ChoiceDialog";
import { ONE_KEY_BY_AGENT, OneKeyByAgent, OneKeySetting, oneKeySummary, useOneKeyPerAgent } from "./_components/OneKeyPerAgent";
import { MeterColumn, RowMeter, RuleFigures } from "./_components/RuleFigures";
import { useFleetAuth } from "@/hooks/useFleetAuth";
import {
  WhiteRoomApiError, alertsGet, controlFailure, governanceCreateRule, governanceDeleteRule, governanceList, governanceUpdateRule, isAuthError,
  performanceAgent, performanceFleetHourly, performanceIndex, roleAssign, roleCreate, roleDelete, roleUpdate, ruleActions as fetchRuleActions, sendSeenList, toolsSeen,
} from "@/lib/whiteroom/client";
import { JobRolesPanel, RolesByRoleCard } from "./_components/JobRoles";
import { roleHistory, roleOfAgent, rulesByRole, rolesViewOf, type RolesView } from "@/lib/job-roles";
import { wouldActsFor } from "@/lib/batched-reads";
import type {
  BlockStreakParams, GovernanceHistoryEntry, JobRole, GovernanceListResult, GovernanceMode, GovernanceResponse, GovernanceRule, GovernanceRuleType, KeywordParams, ModelAllowlistParams, ModelRouteParams, RoutePlan, RuleActionCounts, RuleActionsResult, RuleWouldActResult, SpendCapParams, UnknownGovernanceRule,
} from "@/lib/whiteroom/types";
import { computeSuggestions, RESPONSE_EFFECT, RESPONSE_LABEL, RULE_LABELS, isKnownRuleType, tallyFromRuleActions, UNKNOWN_RULE, type GovernanceSuggestions } from "@/lib/governance";
import { FleetLogin } from "@/components/citadel/FleetLogin";
import { ConfirmDialog } from "@/components/citadel/ConfirmDialog";
import { fetchControlActors, isOrgChange, oldestTime, type ControlActor } from "@/lib/control-actors";
import { canAct, keywordBlockCheck, keywordPhrase, keywordVerb, stopCheck, stopPhrase } from "@/lib/controls-guard";
import { fmtDay, HOUR_MS } from "@/lib/format";
import { localDay } from "@/lib/runs";
import { ROUTES } from "@/lib/routes";
import { UNNAMED_CALLS_REFUSED } from "@/lib/setup";
import {
  appliesNow, commandLookingTools, deleteLookingTools, draftChanges, draftFrom, draftParams, draftProblem, isDirty, money, NO_ACTIONS, rulesFor, ruleSentenceText, spendOverlap,
  type RuleDraft,
  stopping, readRules, routes, suspended, SUSPENDED_TAG, trims,
  weakenings,
  averageDailySpend,
  sameValue, suggestedAllowlistTarget, blockingAllowlist, ownRules, orgCapNote,
  blocksWhen, domainRefusal, domainsHidden, duplicateRules, hiddenList, listHidden, keywordGaps, readLookingTools, sendLookingTools, keywordsShort, modesWithoutBlock, leadCounts, modeCount, notSetUp, ruleCondition, ruleConditionShort, ruleListOf, ruleConditionText, ruleGroups, rowCount, rowMeters, ruleStatus, whoFor, type RowCountCtx,
} from "@/lib/controls-view";
import { readDraft, removeDraft, writeDraft } from "@/lib/controls-draft";
import { checkOrgRules } from "@/lib/org-baseline-heal";
import { OrgBaselineSourceCtx, type OrgBaselineView } from "@/lib/org-baseline-source";
import { OrgBaselineViewCtx, type OrgBaselineShown } from "@/lib/org-baseline-shown";
import { OrgBaselineNoticeFor } from "@/lib/org-notice-context";
import { OrgRulePanel, setBy, SourceTag } from "./_components/OrgRulePanel";
import set from "./_components/settings.module.css";

/** The org view when it couldn't be read: on, no org named, nobody labelled. */
const ORG_UNKNOWN: OrgBaselineView = { on: true, orgName: null, labels: {} };

// The engine caps performance queries at 336h (hours_back check in security.ts).
const SUGGESTION_HOURS = 14 * 24;
const ACTIONS_HOURS = 7 * 24;

export default function ControlsPage() {
  const auth = useFleetAuth();
  if (auth.status !== "authenticated") return <FleetLogin auth={auth} />;
  if (!auth.fleetId) return null;
  // useSearchParams (?rec= Diagnosis suggestion, ?agent= filter) needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <ControlsContent fleetId={auth.fleetId} authKey={auth.authKey} onAuthError={auth.resetSession} />
    </Suspense>
  );
}

type Dialog =
  | { kind: "enforce"; rule: GovernanceRule; next: GovernanceRule }
  | { kind: "stop"; rule: GovernanceRule; next: GovernanceRule }
  | { kind: "keyword"; rule: GovernanceRule; next: GovernanceRule }
  | { kind: "remove"; rule: GovernanceRule }
  | { kind: "weaken"; rule: GovernanceRule; next: GovernanceRule; reasons: string[] }
  | { kind: "downgrade"; rule: GovernanceRule; next: GovernanceRule }
  /** Narrowing a rule for all agents: keep it and add a copy, or move it. `reasons`: anything else the edit weakens. */
  | { kind: "narrow"; rule: GovernanceRule; next: GovernanceRule; reasons: string[]; role?: { id: string; name: string } }
  | { kind: "allow"; models: string[] }
  | { kind: "kwall"; rule: GovernanceRule }
  | { kind: "discard"; label: string; then: () => void };

/** The toast after a change: what happened, and how to undo it. */
type ToastState = { id: number; message: string; undo?: () => void };

/** How long adding "Block tools" waits for the fleet's tools before adding it without them. */
const TOOLS_WAIT_MS = 2000;
/** `p`'s value, or `fallback` if it takes longer than `ms`. */
function within<T>(ms: number, p: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

function ControlsContent({ fleetId, authKey, onAuthError }: { fleetId: string; authKey: string | undefined; onAuthError: (msg?: string) => void }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // The page's own path (the dev preview lives elsewhere), so ?agent= and ?rec= stay on it.
  const pathname = usePathname() ?? ROUTES.controls;
  const suggestionRec = searchParams.get("rec");
  const agentParam = searchParams.get("agent");
  // ?rule=gr_…: a link from elsewhere (a run's Rule activity) opens that rule.
  const ruleParam = searchParams.get("rule");

  const [rules, setRules] = useState<GovernanceRule[]>([]);
  // Rules of a type this build doesn't know: listed, never opened.
  const [unknownRules, setUnknownRules] = useState<UnknownGovernanceRule[]>([]);
  /** Rules the engine isn't running: it is an older version than the one that added their type (after a rollback). */
  const [skippedRules, setSkippedRules] = useState<NonNullable<GovernanceListResult["skippedRules"]>>([]);
  const [history, setHistory] = useState<GovernanceHistoryEntry[]>([]);
  const [agents, setAgents] = useState<string[]>([]);
  const [govV1, setGovV1] = useState(false);
  /** Whether a Tool list rule's Pause can keep the held call for approval here (governance_list heldReplies); false from an older engine. */
  const [heldReplies, setHeldReplies] = useState(false);
  /** Whether a Model routing rule can be set to Enforce here (governance_list routeEnforce); false from an older engine. */
  const [routeEnforce, setRouteEnforce] = useState(false);
  /** Whether Require a step first and Limit a tool's values can be set to Enforce here (governance_list procedureEnforce); false from an older engine. */
  const [procedureEnforce, setProcedureEnforce] = useState(false);
  /** The rule types the engine takes (governance_list ruleTypes); undefined from an older engine. */
  const [ruleTypes, setRuleTypes] = useState<string[] | undefined>(undefined);
  /** What Model routing can do for the fleet's agents (governance_list routePlan); undefined where the engine doesn't say. */
  const [routePlan, setRoutePlan] = useState<RoutePlan | undefined>(undefined);
  const [actors, setActors] = useState<ControlActor[]>([]);
  /** The fleet's job roles (governance_list roles): undefined where job roles aren't on, so none of their controls show. */
  const [roles, setRoles] = useState<JobRole[] | undefined>(undefined);
  const [roleBusy, setRoleBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // True once the rules have actually been read (a failed read sets `loaded` too, with no rules).
  const [listed, setListed] = useState(false);
  const [addingSuggestion, setAddingSuggestion] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<GovernanceSuggestions>({ noCaching: false, onlyModels: null });
  // The fleet's average daily spend over the same 14 days, beside a dollars-a-day spend cap.
  const [dailySpend, setDailySpend] = useState<{ perDay: number; days: number } | null>(null);
  /** rule_would_act per Watch rule, keyed `${id}@${version}`. */
  const [wouldActs, setWouldActs] = useState<Record<string, RuleWouldActResult>>({});
  const [actions, setActions] = useState<RuleActionsResult | null>(null);
  /** The week's rule actions have answered (or failed): until then the Caught this week card is loading. */
  const [actionsDone, setActionsDone] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const fleetRef = useRef(fleetId);
  fleetRef.current = fleetId;
  const ruleOpened = useRef<string | null>(null);
  const openRuleRef = useRef<(id: string | null) => void>(() => {});
  useEffect(() => {
    // A link that's gone (or a new visit) can open the same rule again later.
    if (!ruleParam) { ruleOpened.current = null; return; }
    if (ruleOpened.current === ruleParam || !listed) return;
    ruleOpened.current = ruleParam;
    // A run can name a rule that's since been removed: say so rather than land silently.
    // Through openRule, so an unsaved edit to another rule is asked about first.
    const linked = rules.find((r) => r.id === ruleParam);
    if (linked) {
      // A link to a rule in a closed row opens that row, once, so the rule is in view beside its editor.
      // Whichever row holds it: Off and not set up, the rules for all agents (folded, or "Also covered by…" with one agent picked), or Rules for specific agents.
      // A rule that follows a job role is under Rules by job role, a closed row: that opens too.
      const list = ruleListOf(linked);
      if (list === "off") setOffOpen(true);
      else if (list === "all") { setAllOpen(true); setAlsoOpen(true); }
      else if (list === "own") setOwnOpen(true);
      else if (list === "role") setRolesOpen(true);
      openRuleRef.current(ruleParam);
    } else if (unknownRules.some((r) => r.id === ruleParam)) setOtherOpen(true);
    else if (skippedRules.some((r) => r.id === ruleParam)) setSkippedOpen(true);
    else setNotice("That rule isn’t here any more; it may have been removed. Its changes are in Recent changes.");
  }, [ruleParam, rules, unknownRules, skippedRules, listed]);
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [adding, setAdding] = useState<"closed" | "open" | "busy">("closed");
  // The closed rows under Fleet settings: each starts closed, and opens only when its heading is pressed.
  const [offOpen, setOffOpen] = useState(false);
  const [otherOpen, setOtherOpen] = useState(false);
  const [skippedOpen, setSkippedOpen] = useState(false);
  const [routeOpen, setRouteOpen] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  // The collapsed view: Suggestions and each Fleet settings row start closed unless they need attention
  // (a warning suggestion, a pending step); null: not pressed yet, so it follows that. Rules by job role starts closed.
  const [suggOpen, setSuggOpen] = useState<boolean | null>(null);
  const [routeSetOpen, setRouteSetOpen] = useState<boolean | null>(null);
  const [keySetOpen, setKeySetOpen] = useState<boolean | null>(null);
  const [rolesOpen, setRolesOpen] = useState(false);
  // One key per agent, read once for its setting's row and its closed row; the reads start once the rules are in.
  const oneKey = useOneKeyPerAgent({ fleetId, authKey, onAuthError, enabled: listed });
  /** Whether alerts have somewhere to go (Slack or Teams); null while unknown or unreadable. */
  const [alertChannel, setAlertChannel] = useState<boolean | null>(null);
  /** When the rules were last read, for the header's "Live · updated". */
  const [listedAt, setListedAt] = useState<number | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [toast, setToastState] = useState<ToastState | null>(null);
  const toastId = useRef(0);
  const showToast = useCallback((message: string, undo?: () => void) => setToastState({ id: ++toastId.current, message, undo }), []);
  /** "Also covered by N rules for all agents", while one agent is picked. */
  const [alsoOpen, setAlsoOpen] = useState(false);
  // Rules for all agents starts open. Rules for specific agents is a closed row (null: not pressed yet).
  const [allOpen, setAllOpen] = useState(true);
  const [ownOpen, setOwnOpen] = useState<boolean | null>(null);
  /** Each agent's average daily spend (14 days), for a spend cap on specific agents; null: couldn't read. */
  const [agentSpend, setAgentSpend] = useState<Record<string, { perDay: number; days: number } | null>>({});
  /** Each agent's calls since a rule's last change, for the Enforce confirm's "every call" warning. */
  const [agentCalls, setAgentCalls] = useState<Record<string, number>>({});
  // Opening a rule moves focus into the editor on a wide screen (a phone's sheet focuses ‹ Controls).
  const focusEditor = useRef(false);
  /** The rule Add rule just made: its editor opens with When expanded. */
  const [justAdded, setJustAdded] = useState<string | null>(null);
  /** The rule whose unsaved edit was just brought back: its editor opens with When expanded, as it was left. */
  const [restoredEdit, setRestoredEdit] = useState<string | null>(null);

  // Org baseline rules (spec §3.3). A rule the org set (orgRuleId) is locked whatever the flag says: only the
  // org console changes it, so a flag rolled back can't make it look editable. Normally there are none with it off.
  /** A rule set by the fleet's organization: locked here, changed only in the org console. */
  const isOrg = (r: Pick<GovernanceRule, "orgRuleId">) => !!r.orgRuleId;
  const orgRuleIds = useMemo(() => new Set(rules.filter((r) => r.orgRuleId).map((r) => r.id)), [rules]);
  // Which org sets them and how to name who changed them: asked only with WR_ORG_BASELINE on (the root layout
  // sets this context only then), once the rules are in, and again when the history names someone new.
  const orgSource = useContext(OrgBaselineSourceCtx);
  const orgFlagOn = useContext(OrgBaselineNoticeFor) !== null;
  const historyActors = useMemo(() => [...new Set(history.map((h) => h.by).filter((b) => b.startsWith("user:")).map((b) => b.slice(5)))].sort().join("\n"), [history]);
  const [orgRead, setOrgRead] = useState<{ fleetId: string; view: OrgBaselineView; failed?: boolean } | null>(null);
  const [orgRetry, setOrgRetry] = useState(0);
  useEffect(() => {
    if (!orgFlagOn || !listed) return;
    let live = true;
    orgSource.view(fleetId, historyActors ? historyActors.split("\n") : []).then(
      (view) => { if (live) setOrgRead({ fleetId, view }); },
      // Unreachable: the rules stay locked with no org named; asked again on the next focus or fleet.
      () => { if (live) setOrgRead({ fleetId, view: ORG_UNKNOWN, failed: true }); },
    );
    return () => { live = false; };
  }, [fleetId, historyActors, orgFlagOn, orgSource, listed, orgRetry]);
  const orgFailed = !!orgRead?.failed && orgRead.fleetId === fleetId;
  useEffect(() => {
    if (!orgFailed) return;
    const again = () => setOrgRetry((n) => n + 1);
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [orgFailed]);
  const orgView = orgRead?.fleetId === fleetId ? orgRead.view : null;
  const orgOn = orgFlagOn && (orgView ? orgView.on : true);
  const orgShown: OrgBaselineShown | null = orgOn
    ? { on: true, orgName: orgView?.orgName ?? null, labels: orgView?.labels ?? {}, orgRuleIds, sources: orgView?.sources ?? {}, updating: orgView?.updating ?? null }
    : null;
  /** Who set an org-managed rule: its department (departments on), else the org. */
  const sourceOf = (r: Pick<GovernanceRule, "orgRuleId">) => (r.orgRuleId ? orgShown?.sources[r.orgRuleId] : undefined);

  // Trusted from the URL until the agents load, then only if it names one.
  const agentFilter = agentParam && (!loaded || agents.includes(agentParam)) ? agentParam : null;
  const selected = selectedId ? rules.find((r) => r.id === selectedId) ?? null : null;
  // What's selected and being edited now, for a save that finishes later.
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const dirty = !!(selected && draft && isDirty(draft, selected));

  // ── An unsaved edit survives leaving the page (Back, Forward, reload) ──
  // Restore first, then keep: nothing reads or writes the saved draft until the
  // rules are in and it has been restored, dropped or left for later. Otherwise
  // the first render (nothing selected, so nothing dirty) would wipe it.
  const [draftPhase, setDraftPhase] = useState<"pending" | "done">("pending");
  // The "is back" note goes with the edit it's about: once that's saved, discarded or undone, it would be wrong.
  const restoreNotice = useRef<string | null>(null);
  const clearRestoreNotice = useCallback(() => {
    const note = restoreNotice.current;
    restoreNotice.current = null;
    if (note) setNotice((n) => (n === note ? null : n));
  }, []);
  useEffect(() => {
    if (draftPhase !== "pending") return;
    // The rules didn't load: leave the draft for the next visit.
    if (listFailed) { setDraftPhase("done"); return; }
    if (!listed) return;
    setDraftPhase("done");
    const saved = readDraft(fleetId);
    if (!saved) return;
    // A suggestion being added, or a link to another rule, comes first; the draft waits.
    if (suggestionRec || (ruleParam && ruleParam !== saved.ruleId)) return;
    const rule = rules.find((r) => r.id === saved.ruleId);
    // Gone, or not that rule any more (the id was reused for another kind): nothing to bring back.
    if (!rule || rule.ruleType !== saved.draft.ruleType) { removeDraft(fleetId); return; }
    if (rule.version !== saved.version) {
      removeDraft(fleetId);
      setNotice(`${RULE_LABELS[rule.ruleType]} changed since you edited it, so your unsaved change was dropped.`);
      return;
    }
    focusEditor.current = true;
    setRestoredEdit(rule.id);
    setSelectedId(rule.id);
    setDraft(saved.draft);
    restoreNotice.current = `Your unsaved change to ${RULE_LABELS[rule.ruleType]} is back. Save or discard it.`;
    setNotice(restoreNotice.current);
  }, [draftPhase, listed, listFailed, rules, fleetId, suggestionRec, ruleParam]);
  // Kept while it differs from the rule; cleared when an edit goes back to the rule as saved.
  // Save and Discard clear it themselves (below), since they can close the editor too.
  const keptFor = useRef<string | null>(null);
  useEffect(() => {
    if (draftPhase !== "done") return;
    if (dirty && selected && draft) {
      writeDraft(fleetId, { ruleId: selected.id, version: selected.version, draft });
      keptFor.current = selected.id;
    } else if (keptFor.current && selected?.id === keptFor.current) {
      removeDraft(fleetId);
      keptFor.current = null;
      clearRestoreNotice();
    }
  }, [draftPhase, dirty, selected, draft, fleetId, clearRestoreNotice]);
  const dropKept = useCallback(() => { removeDraft(fleetId); keptFor.current = null; clearRestoreNotice(); }, [fleetId, clearRestoreNotice]);

  // Only the newest load may set names or counts: an older one finishing last would undo it.
  const actorsReq = useRef(0);
  const wouldReq = useRef(0);
  const loadActors = useCallback((h: GovernanceHistoryEntry[]) => {
    const id = ++actorsReq.current;
    return fetchControlActors(fleetId, oldestTime(h)).then((a) => { if (id === actorsReq.current) setActors(a); });
  }, [fleetId]);

  const handleError = useCallback((e: unknown, what: string, plain: (reason: string) => string = (r) => r) => {
    const failure = controlFailure(e);
    if (failure === "sign-out") { onAuthError(); return; }
    if (failure === "refused") { setError((e as Error).message); return; }
    // The engine said why: show that, so the person knows what to change.
    if (e instanceof WhiteRoomApiError && e.reason) { const why = plain(e.reason); setError(`Couldn’t ${what}. ${why[0].toUpperCase()}${why.slice(1)}`); return; }
    setError(`Couldn’t ${what}. Your last change may not have been saved — refreshed from the server.`);
  }, [onAuthError]);

  // Org baseline self-heal (spec §5.3): once per fleet opened, the server compares the org rules here with the org's.
  const orgChecked = useRef<string | null>(null);
  const reload = useRef<(() => Promise<boolean>) | null>(null);

  /** Reloads the rules; resolves false if that failed. */
  const fetchData = useCallback(async (): Promise<boolean> => {
    try {
      const d = await governanceList(fleetId, authKey);
      // Only with WR_ORG_BASELINE on: off, it costs no request.
      if (orgFlagOn && orgChecked.current !== fleetId) {
        orgChecked.current = fleetId;
        const org = d.rules.filter((r) => r.orgRuleId).map(({ orgRuleId, mode, response, alsoNotify, params }) => ({ orgRuleId, mode, response, alsoNotify, params }));
        // Off the render path: a fleet put right reloads its rules; anything else changes nothing here.
        void checkOrgRules(fleetId, org).then((changed) => { if (changed) void reload.current?.(); }, () => {});
      }
      // The Watch rules' counts, in one read per 50. A failed read leaves its rules without a line rather than "hasn't fired".
      const req = ++wouldReq.current;
      void wouldActsFor(fleetId, d.rules.filter((r) => r.mode === "watch"), authKey)
        .then((counts) => { if (req === wouldReq.current) setWouldActs(counts); });
      setRules(readRules(d.rules, d.routeEnforce === true));
      setUnknownRules(d.unknownRules ?? []);
      setSkippedRules(Array.isArray(d.skippedRules) ? d.skippedRules : []);
      setHistory(d.history);
      void loadActors(d.history);
      setAgents(d.agents);
      setGovV1(!!d.govV1);
      setHeldReplies(d.heldReplies === "supported");
      setRouteEnforce(d.routeEnforce === true);
      setProcedureEnforce(d.procedureEnforce === true);
      setRuleTypes(Array.isArray(d.ruleTypes) ? d.ruleTypes : undefined);
      setRoles(Array.isArray(d.roles) ? d.roles : undefined);
      // Taken only when it has the shape the switch reads: anything else leaves the switch with the rules alone.
      setRoutePlan(d.routePlan && Array.isArray(d.routePlan.pairs) && Array.isArray(d.routePlan.noCheaper) && Array.isArray(d.routePlan.paired) && Array.isArray(d.routePlan.idle) ? d.routePlan : undefined);
      setLoaded(true);
      setListed(true);
      setListedAt(Date.now());
      setListFailed(false);
      return true;
    } catch (e) {
      if (isAuthError(e)) { onAuthError(); return false; }
      setError("Couldn’t load your rules.");
      setListFailed(true);
      setLoaded(true);
      return false;
    }
  }, [fleetId, authKey, onAuthError, loadActors, orgFlagOn]);

  useEffect(() => { reload.current = fetchData; void fetchData(); }, [fetchData]);

  // Rule actions over the last 7 days, as Performance counts them. Optional: no card line without them.
  useEffect(() => {
    let cancelled = false;
    // Another fleet or session key: never the last one's counts under this one, and the card loads again.
    setActions(null);
    setActionsDone(false);
    const from = Date.now() - ACTIONS_HOURS * HOUR_MS;
    fetchRuleActions(fleetId, { fromDay: localDay(from), toDay: localDay() }, authKey, ACTIONS_HOURS)
      .then((d) => { if (!cancelled && !("unsupported" in d)) setActions(d); }, () => {})
      .finally(() => { if (!cancelled) setActionsDone(true); });
    return () => { cancelled = true; };
  }, [fleetId, authKey]);

  useEffect(() => {
    let cancelled = false;
    // null: an engine without alerts, so nothing to say either way.
    setAlertChannel(null);
    alertsGet(fleetId).then((a) => { if (!cancelled && a) setAlertChannel(!!a.slack || !!a.teams); }, () => {});
    return () => { cancelled = true; };
  }, [fleetId]);

  // The fleet's own tools for the tool pickers: read once a picker shows (or "Block tools" is added), not on load.
  const [seenTools, setSeenTools] = useState<{ fleetId: string; tools: string[] } | null>(null);
  const toolsRead = useRef<{ fleetId: string; authKey: string | undefined; tools: Promise<string[]> } | null>(null);
  const seenToolsRef = useRef(seenTools);
  seenToolsRef.current = seenTools;
  const fleetTools = useMemo(() => (seenTools?.fleetId === fleetId ? seenTools.tools : []), [seenTools, fleetId]);
  const readFleetTools = useCallback(() => {
    if (toolsRead.current?.fleetId !== fleetId || toolsRead.current.authKey !== authKey) {
      const forFleet = fleetId;
      const read = { fleetId, authKey, tools: Promise.resolve<string[]>([]) };
      // A failed read leaves the pickers as they are (the last good list, if any), and the next picker shown asks again.
      const got = toolsSeen(fleetId, authKey).then((t) => t, () => null);
      read.tools = got.then((t) => {
        // Only the current read sets the list: a late one for another fleet or session key is dropped.
        if (toolsRead.current !== read) return t ?? [];
        if (t) setSeenTools({ fleetId: forFleet, tools: t });
        else toolsRead.current = null;
        return t ?? (seenToolsRef.current?.fleetId === forFleet ? seenToolsRef.current.tools : []);
      });
      toolsRead.current = read;
    }
    return toolsRead.current.tools;
  }, [fleetId, authKey]);

  // A Where tools can send data rule's Seen list, read when it's opened and after each save (the
  // engine drops rows its list now allows). Only for the owner: a reader without the list gets none.
  const seenKey = selected && selected.ruleType === "send_limit" && !domainsHidden(selected) ? `${fleetId}\n${selected.id}` : null;
  const seenVersion = selected?.version ?? 0;
  const [seen, setSeen] = useState<{ key: string; state: SeenState } | null>(null);
  const [seenTry, setSeenTry] = useState(0);
  useEffect(() => {
    if (!seenKey) return;
    let cancelled = false;
    const [forFleet, ruleId] = seenKey.split("\n");
    // A re-read of the same rule keeps its rows on screen until the new ones arrive.
    setSeen((cur) => (cur?.key === seenKey && cur.state.status === "ok" ? cur : { key: seenKey, state: { status: "loading" } }));
    sendSeenList(forFleet, ruleId, authKey).then(
      (r) => { if (!cancelled) setSeen({ key: seenKey, state: { status: "ok", rows: r.rows, full: r.full, fleetFull: r.fleetFull } }); },
      () => { if (!cancelled) setSeen({ key: seenKey, state: { status: "failed" } }); },
    );
    return () => { cancelled = true; };
  }, [seenKey, seenVersion, seenTry, authKey]);
  const seenState = seenKey && seen?.key === seenKey ? seen.state : seenKey ? ({ status: "loading" } as const) : undefined;

  // A Data deletion rule's editor lists the fleet's command tools that aren't on it, so its tools are read each time one opens
  // (a read that failed is asked for again; one that worked is kept).
  const opensDeletionRule = selected?.ruleType === "data_deletion" ? selected.id : null;
  useEffect(() => { if (opensDeletionRule) void readFleetTools(); }, [opensDeletionRule, readFleetTools]);

  // Suggested rules come from real traffic; the performance store is optional, so a failure just means none.
  useEffect(() => {
    let cancelled = false;
    // Another fleet, or a failed read: never the last fleet's spend beside this one's cap.
    setDailySpend(null);
    // Each read on its own: a failed model index doesn't hide the spend, nor the other way round.
    const hourly = performanceFleetHourly(fleetId, SUGGESTION_HOURS, authKey);
    hourly.then((h) => { if (!cancelled) setDailySpend(averageDailySpend(h, SUGGESTION_HOURS / 24)); }, () => {});
    Promise.all([performanceIndex(fleetId, SUGGESTION_HOURS, authKey), hourly])
      .then(([index, h]) => { if (!cancelled) setSuggestions(computeSuggestions(index, h)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [fleetId, authKey]);

  // ── Leaving with unsaved changes asks first ─────────────────────
  /** Runs `go` now, or after "Discard your changes?" when there are some. */
  const guard = useCallback((go: () => void) => {
    if (dirty && selected) setDialog({ kind: "discard", label: RULE_LABELS[selected.ruleType], then: go });
    else go();
  }, [dirty, selected]);

  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    // A link elsewhere in the app (the sidebar, a "→" link) asks too.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank") return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.hash)) return;
      e.preventDefault();
      e.stopPropagation();
      setDialog({ kind: "discard", label: selected ? RULE_LABELS[selected.ruleType] : "this rule", then: () => router.push(url.pathname + url.search + url.hash) });
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => { window.removeEventListener("beforeunload", onUnload); document.removeEventListener("click", onClick, true); };
  }, [dirty, selected, router]);

  // A rule selected without a draft (a Diagnosis suggestion just added it, say) opens in the editor too.
  useEffect(() => {
    if (selected && !draft) setDraft(draftFrom(selected));
  }, [selected, draft]);

  const openRule = (id: string | null) => {
    if ((id === selectedId && (id === null || draft)) || saving) return;
    guard(() => {
      if (suggestionRec) router.replace(withParams({ rec: null }));
      setError(null);
      setNotice(null);
      focusEditor.current = !!id;
      setSelectedId(id);
      const r = id ? rules.find((x) => x.id === id) : null;
      setDraft(r ? draftFrom(r) : null);
    });
  };
  openRuleRef.current = openRule;
  // On a wide screen, focus goes to the editor's title once it shows, so the keyboard lands in it.
  useEffect(() => {
    if (!focusEditor.current || !selectedId || !draft) return;
    focusEditor.current = false;
    if (window.matchMedia?.('(max-width: 720px)').matches) return;
    document.getElementById('ctl-ed-title')?.focus({ preventScroll: false });
  }, [selectedId, draft]);
  // On phones the editor is a sheet over the list: Escape closes it, as ‹ Controls does
  // (an unsaved edit is asked about first). Not while a dialog is open over it.
  const sheetOpen = !!(selected && draft && !suggestionRec);
  useEffect(() => {
    if (!sheetOpen || dialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && window.matchMedia('(max-width: 720px)').matches) openRuleRef.current(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheetOpen, dialog]);
  // On phones the sheet is modal: what's behind it (header, list, tab bar) is
  // inert, focus starts on ‹ Controls, and goes back where it was on close.
  // Follows the layout if the window crosses the phone width meanwhile.
  useEffect(() => {
    const phone = window.matchMedia?.('(max-width: 720px)');
    if (!sheetOpen || !phone) return;
    const from = document.activeElement as HTMLElement | null;
    const behind = [...document.querySelectorAll<HTMLElement>('.ctl-main, .wr-tabbar')];
    const apply = () => {
      behind.forEach((e) => { e.inert = phone.matches; });
      if (phone.matches) document.querySelector<HTMLElement>('aside.is-sheet .gov-edhead__back')?.focus();
    };
    apply();
    phone.addEventListener('change', apply);
    return () => {
      phone.removeEventListener('change', apply);
      behind.forEach((e) => { e.inert = false; });
      if (phone.matches && from?.isConnected) from.focus();
    };
  }, [sheetOpen]);

  /** The current URL with some search params changed (null removes one). */
  const withParams = (changes: Record<string, string | null>) => {
    const q = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(changes)) { if (v === null) q.delete(k); else q.set(k, v); }
    const s = q.toString();
    return s ? `${pathname}?${s}` : pathname;
  };

  // ── Job roles (job roles spec 15.2, 15.3) ───────────────────────
  // The side panel from the URL: ?view=roles, or ?view=roles&role=jr_…. Only where roles are on.
  const rolesView: RolesView | null = roles ? rolesViewOf(searchParams) : null;
  /** Opens the side panel on the list, the Add form or a role (null closes it). An open rule's unsaved edit is asked about first. */
  const showRoles = (v: RolesView | null) => guard(() => {
    setSelectedId(null);
    setDraft(null);
    router.replace(withParams({ view: v ? "roles" : null, role: v?.kind === "role" ? v.roleId : v?.kind === "add" ? "new" : null, rule: null, rec: null }));
  });
  /** A role change, then the list read again. Resolves to what to tell the person, or null once saved. */
  const roleCall = async <T,>(call: () => Promise<T>, after?: (res: T) => void): Promise<string | null> => {
    setRoleBusy(true);
    try {
      const res = await call();
      await fetchData();
      after?.(res);
      return null;
    } catch (e) {
      // Not saved: the panel keeps the change open while sign-in is asked for.
      if (isAuthError(e)) { onAuthError(); return "Sign in again to save this."; }
      // It may or may not have saved (a timeout): read the list again so what shows is what's there.
      void fetchData();
      if (e instanceof WhiteRoomApiError && e.reason && e.status !== undefined && e.status < 500) return e.reason;
      return "Couldn’t save this. The list was read again; check it before trying again.";
    } finally {
      setRoleBusy(false);
    }
  };

  // ── Save ────────────────────────────────────────────────────────
  /** Saves the draft, or asks first. */
  const save = (weakenChecked = false) => {
    if (!selected || !draft || !dirty || isOrg(selected)) return;
    // A rule already enforcing keeps Enforce where it isn't offered: the engine takes it.
    const problem = draftProblem(draft, { routeEnforce, procedureEnforce: procedureEnforce || selected.mode === "enforce" });
    if (problem) { setError(problem); return; }
    const parsed = draftParams(draft);
    const next: GovernanceRule = { ...selected, mode: draft.mode, response: draft.response, alsoNotify: draft.alsoNotify, appliesTo: draft.appliesTo, params: "params" in parsed ? parsed.params : selected.params };
    const ask = (d: Dialog) => setDialog(d);
    // Anything that makes the rule weaker is said and confirmed first (the change log can undo it).
    if (!weakenChecked) {
      // A rule that suspended itself is changing no call: stepping it down takes nothing away, so only
      // its other changes are weighed. Who it covers is still asked.
      const was = suspended(selected) ? { ...selected, mode: next.mode } : selected;
      const reasons = weakenings(was, next);
      // Narrowing a rule for all agents asks who it should cover: a copy (the safe choice) or a move.
      if (selected.appliesTo === "all" && next.appliesTo !== "all" && next.appliesTo.length > 0) {
        // Onto a job role: the dialog names the role, and a copy follows the role (its members now and later).
        const onto = draft.roleId ? roles?.find((x) => x.id === draft.roleId) : undefined;
        return ask({ kind: "narrow", rule: selected, next, reasons: weakenings(selected, { ...next, appliesTo: "all" }), ...(onto && { role: { id: onto.id, name: onto.name } }) });
      }
      // Only stepping down from Enforce, nothing else weaker: "Stop blocking with this rule?"
      if (was.mode === "enforce" && next.mode !== "enforce" && !weakenings(selected, { ...next, mode: selected.mode }).length) {
        return ask({ kind: "downgrade", rule: selected, next });
      }
      if (reasons.length) return ask({ kind: "weaken", rule: selected, next, reasons });
    }
    // A rule that would stop agents must have run in Watch for a day, and is confirmed by typing who it covers.
    const stop = stopCheck(selected, { mode: draft.mode, response: draft.response }, history);
    if (stop.kind === "blocked") { setError(stop.reason); return; }
    if (stop.kind === "confirm") return ask({ kind: "stop", rule: selected, next });
    // A Keywords rule that stops incoming data ends the run: the same day in Watch and typed confirmation.
    const kw = keywordBlockCheck(selected, { mode: draft.mode, response: draft.response, params: next.params }, history);
    if (kw.kind === "blocked") { setError(kw.reason); return; }
    if (kw.kind === "confirm") return ask({ kind: "keyword", rule: selected, next });
    if (draft.mode === "enforce" && selected.mode !== "enforce") return ask({ kind: "enforce", rule: selected, next });
    void commit(selected, draft);
  };

  /** Turns a Model routing rule that suspended itself back on: a save that sets it to Enforce again. */
  const resume = async (rule: GovernanceRule) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { rule: saved } = await governanceUpdateRule(fleetId, rule.id, { mode: "enforce", ifVersion: rule.version }, authKey);
      setRules((rs) => rs.map((r) => (r.id === saved.id && saved.version >= r.version ? saved : r)));
      if (selectedRef.current === saved.id) setDraft(draftFrom(saved));
      showToast(`${RULE_LABELS[saved.ruleType]} is back on for ${whoFor(saved.appliesTo)}.`);
      void fetchData();
    } catch (e) {
      if (e instanceof WhiteRoomApiError && e.status === 409) setError("This rule changed somewhere else. It’s been reloaded: try again.");
      else handleError(e, "turn the rule back on");
      void fetchData();
    } finally {
      setSaving(false);
    }
  };

  /** Routes an agent again that a Model routing rule had stopped routing after a problem: a save of the rule as it is, naming the agent. */
  const tryAgain = async (rule: GovernanceRule, agentId: string) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { suspended: _suspended, ...params } = rule.params as ModelRouteParams;
      const { rule: saved } = await governanceUpdateRule(fleetId, rule.id, { params: { ...params, tryAgain: agentId }, ifVersion: rule.version }, authKey);
      setRules((rs) => rs.map((r) => (r.id === saved.id && saved.version >= r.version ? saved : r)));
      if (selectedRef.current === saved.id) setDraft(draftFrom(saved));
      showToast(`${RULE_LABELS[saved.ruleType]} will route ${agentId} again.`);
      void fetchData();
    } catch (e) {
      if (e instanceof WhiteRoomApiError && e.status === 409) setError("This rule changed somewhere else. It’s been reloaded: try again.");
      else handleError(e, "route the agent again");
      void fetchData();
    } finally {
      setSaving(false);
    }
  };

  /** The Model routing switch: puts the whole fleet in a mode, one rule save after another. A save that fails stops the rest; the reload shows what took. */
  const switchRouting = async (mode: GovernanceMode) => {
    const steps = switchSteps(mode, routePlan, rules);
    if (steps.length === 0) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      for (const step of steps) {
        if (step.kind === "create") {
          const { rule: created } = await governanceCreateRule(fleetId, {
            ruleType: "model_route", mode: step.mode, params: { ladder: step.ladder }, appliesTo: step.agents,
            description: `${RULE_LABELS.model_route} turned on for ${step.agents.join(", ")}`.slice(0, 200),
          }, authKey);
          setRules((rs) => [...rs, created]);
        } else {
          // Only what changes is sent: a rule already in the mode isn't sent its mode again (for a rule that stopped itself, that would turn it back on).
          const { rule: saved } = await governanceUpdateRule(fleetId, step.rule.id, { ...(step.mode && { mode: step.mode }), ...(step.agents && { appliesTo: step.agents }), ifVersion: step.rule.version }, authKey);
          setRules((rs) => rs.map((r) => (r.id === saved.id && saved.version >= r.version ? saved : r)));
        }
      }
      showToast(mode === "off" ? `${RULE_LABELS.model_route} is off.` : `${RULE_LABELS.model_route} is in ${MODE_LABEL[mode]}.`);
      void fetchData();
    } catch (e) {
      if (e instanceof WhiteRoomApiError && e.status === 409) setError("A rule changed somewhere else. Your rules have been reloaded: try again.");
      else handleError(e, "change Model routing");
      void fetchData();
    } finally {
      setSaving(false);
    }
  };
  /** Routing set agent by agent: the fleet's routing rule if it has one, else a new rule. */
  const chooseRouting = () => {
    const own = rules.find((r) => r.ruleType === "model_route");
    if (!own) { setAdding("open"); return; }
    setSelectedId(own.id);
    setDraft(draftFrom(own));
  };

  // ── Undo (lib/rule-history) ─────────────────────────────────────
  // Never edits the log: an update's old settings go into the editor and are
  // saved as a new change, through the checks above; a removed rule comes
  // back as a new rule in Watch.
  // Removals added back in this visit: hidden at once, before the reload brings the log's own "added" line.
  const [restored, setRestored] = useState<Set<string>>(() => new Set());
  const undoOf = (h: GovernanceHistoryEntry) => {
    // A job role's rule follows its role: an Undo would send agents the engine refuses for it, and a move onto or off a role is undone in Who.
    // Nor a change the org made: its rules are the org's to change (and to add back).
    const u = restored.has(h.id) || roleHistory(h, rules) || isOrgChange(h, actors, orgRuleIds) ? null : undoFor(h, rules, history);
    return u?.kind === "restore" && listHidden(u.rule) ? null : u;
  };
  const undo = (u: Undo, entryId?: string) => {
    if (u.kind === "update") {
      const r = rules.find((x) => x.id === u.ruleId);
      if (!r) return;
      guard(() => {
        if (suggestionRec) router.replace(withParams({ rec: null }));
        setSelectedId(r.id);
        setDraft(draftFrom({ ...r, ...u.changes }));
        setError(null);
        setNotice("The settings from before that change are filled in. Check them, then Save.");
      });
      return;
    }
    guard(() => void restore(u.rule, entryId));
  };

  // The toast's Undo after a save puts the settings from before straight back: the person
  // just made that change and is taking it back, so it isn't asked about again. It's a new
  // entry in the change log, over the version that save made: if the rule changed again
  // since (another tab, a teammate), nothing is overwritten.
  const undoSaved = (before: GovernanceRule, saved: GovernanceRule) => {
    guard(() => void (async () => {
      // One Undo at a time: a double click or a second toast's Undo can't send it twice.
      if (undoBusy.current) return;
      const r = rules.find((x) => x.id === saved.id);
      if (!r) { showToast("That rule isn’t here any more, so there’s nothing to undo."); return; }
      if (r.version !== saved.version) { showToast("This rule changed again since, so Undo left it as it is."); return; }
      undoBusy.current = true;
      setSaving(true);
      setError(null);
      try {
        // Only what that save changed, as Save sends: a list the engine hid (Keywords) is never written back empty.
        const changes = {
          ...(before.mode !== saved.mode && { mode: before.mode }),
          ...((before.response ?? "block") !== (saved.response ?? "block") && { response: before.response ?? "block" }),
          ...(!!before.alsoNotify !== !!saved.alsoNotify && { alsoNotify: !!before.alsoNotify }),
          ...(!sameValue(before.appliesTo, saved.appliesTo) && { appliesTo: before.appliesTo }),
          // A Keywords or domain list the engine hid can't be written back: the editor can't change it either.
          ...(!sameValue(before.params, saved.params) && !listHidden(before) && { params: before.params }),
        };
        const { rule: back } = await governanceUpdateRule(fleetId, r.id, { ...changes, ifVersion: saved.version, description: "Undid the last change" }, authKey);
        setRules((rs) => rs.map((x) => (x.id === back.id && back.version >= x.version ? back : x)));
        if (selectedRef.current === back.id) setDraft(draftFrom(back));
        showToast(`Undone. ${RULE_LABELS[back.ruleType]} is back to how it was (${modeTagText(back)}).`);
      } catch (e) {
        if (e instanceof WhiteRoomApiError && e.status === 409) showToast("This rule changed again since, so Undo left it as it is.");
        else handleError(e, "undo the change");
      } finally { undoBusy.current = false; setSaving(false); void fetchData(); }
    })());
  };
  const cancelDialog = () => setDialog(null);
  const undoBusy = useRef(false);
  // A toast's Undo runs after later renders: through this ref it sees the page as it is then
  // (an edit made since is asked about first), not as it was when the toast opened.
  const live = useRef({ undoSaved: (_: GovernanceRule, __: GovernanceRule) => {}, restore: (_: GovernanceRule) => {}, undoAdded: (_: GovernanceRule) => {}, guard: (go: () => void) => go() });

  /** Undo of something this visit added: removes it again. */
  const undoAdded = async (created: GovernanceRule) => {
    const ruleId = created.id;
    if (undoBusy.current) return;
    // Changed since it was added (edited, switched to Enforce, a teammate): Undo leaves that work alone.
    const now = rules.find((r) => r.id === ruleId);
    if (!now) { showToast("That rule isn’t here any more, so there’s nothing to undo."); return; }
    if (now.version !== created.version) { showToast("This rule changed again since, so Undo left it as it is."); return; }
    undoBusy.current = true;
    setSaving(true);
    setError(null);
    try {
      // The engine's delete takes no version, so read the rule fresh first: a teammate's edit since the
      // page last loaded is left alone too. Best effort: an edit landing between this read and the
      // delete is still removed (closing that needs a versioned delete on the engine).
      const fresh = (await governanceList(fleetId, authKey)).rules.find((r) => r.id === ruleId);
      if (!fresh) { showToast("That rule isn’t here any more, so there’s nothing to undo."); return; }
      if (fresh.version !== created.version) { showToast("This rule changed again since, so Undo left it as it is."); return; }
      await governanceDeleteRule(fleetId, ruleId, authKey);
      setRules((rs) => rs.filter((r) => r.id !== ruleId));
      if (selectedRef.current === ruleId) { setSelectedId(null); setDraft(null); }
      showToast("Change undone.");
    } catch (e) { handleError(e, "undo the change"); }
    finally { undoBusy.current = false; setSaving(false); void fetchData(); }
  };

  const restore = async (rule: Extract<Undo, { kind: "restore" }>["rule"], entryId?: string) => {
    // A Keywords list the engine hid can't be added back: it would come back with no words.
    const hidden = hiddenList(rule);
    if (hidden) { setError(`This rule’s ${hidden} are hidden here, so it can’t be added back from this page. Reload the page and try again.`); return; }
    if (undoBusy.current) return;
    undoBusy.current = true;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { rule: created } = await governanceCreateRule(fleetId, {
        ruleType: rule.ruleType, mode: "watch", response: rule.response, alsoNotify: rule.alsoNotify,
        params: rule.params, appliesTo: rule.appliesTo, description: `Added back ${RULE_LABELS[rule.ruleType]} rule`,
      }, authKey);
      setRules((rs) => [...rs, created]);
      if (entryId) setRestored((s) => new Set(s).add(entryId));
      focusEditor.current = true;
      setSelectedId(created.id);
      setDraft(draftFrom(created));
      showToast(`${RULE_LABELS[rule.ruleType]} is back, in Watch.${rule.mode === "enforce" ? " Turn on Enforce when you’re ready." : ""}`);
      void fetchData();
    } catch (e) {
      handleError(e, "add the rule back");
    } finally {
      undoBusy.current = false;
      setSaving(false);
    }
  };

  // Narrowing a rule for all agents can keep it and add a copy just for the picked agents instead:
  // the original rule's settings (only the narrowing, none of the edit's other changes), in Record
  // only like any new rule. The original is left as it was.
  const copyFor = async (rule: GovernanceRule, agentsPicked: string[], role?: { id: string; name: string }) => {
    if (!agentsPicked.length || saving) return;
    const hidden = hiddenList(rule);
    if (hidden) {
      setDialog(null);
      setError(`This rule’s ${hidden} are hidden here, so it can’t be copied. Reload the page and try again.`);
      return;
    }
    const next = { ...rule, appliesTo: agentsPicked };
    // Already made (say, Save and Copy again): don't add a second, identical rule. Identical means
    // the same type, settings, response, alert and agents, whatever order the settings come in.
    const who = role ? `job role ${role.name}` : agentsPicked.join(", ");
    if (rules.some((r) => r.ruleType === next.ruleType && sameValue(r.params, next.params) && (role ? r.roleId === role.id : !r.roleId && sameValue(r.appliesTo, agentsPicked))
      && (r.response ?? "block") === (next.response ?? "block") && !!r.alsoNotify === !!next.alsoNotify)) {
      setDialog(null);
      setDraft((cur) => (cur ? { ...cur, appliesTo: "all" } : cur));
      setNotice(`There's already a copy for ${who}. The rule for all agents is unchanged.`);
      return;
    }
    const forFleet = fleetId;
    setDialog(null);
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { rule: created } = await governanceCreateRule(fleetId, {
        ruleType: next.ruleType, mode: "watch", response: next.response, alsoNotify: next.alsoNotify, params: next.params, appliesTo: agentsPicked,
        ...(role && { roleId: role.id }),
        description: `Added a copy of the ${RULE_LABELS[next.ruleType]} rule for ${who}`,
      }, authKey);
      // Signed into another fleet meanwhile: this answer isn't for the page now on screen.
      if (fleetRef.current !== forFleet) return;
      setRules((rs) => [...rs, created]);
      // The rest of the edit stays: only the narrowing is undone (the original keeps covering all agents).
      setDraft((cur) => (cur ? { ...cur, appliesTo: "all" } : cur));
      showToast(`Added a ${RULE_LABELS[next.ruleType]} rule just for ${who}, in Watch. Everyone else keeps the original.`, () => live.current.undoAdded(created));
      void fetchData();
    } catch (e) {
      if (fleetRef.current === forFleet) handleError(e, "add the copy");
    } finally {
      setSaving(false);
    }
  };

  const commit = async (rule: GovernanceRule, d: RuleDraft) => {
    const changes = draftChanges(d, rule);
    setDialog(null);
    if (!changes) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    const sent = JSON.stringify(d);
    try {
      // Only over the version the checks above were made on: another tab's change wins, and this one asks again.
      const { rule: saved } = await governanceUpdateRule(fleetId, rule.id, { ...changes, ifVersion: rule.version }, authKey);
      setRules((rs) => rs.map((r) => (r.id === saved.id && saved.version >= r.version ? saved : r)));
      // Only the draft that was saved becomes the saved rule's: never one edited since, or another rule's.
      if (selectedRef.current === saved.id) setDraft((cur) => (cur && JSON.stringify(cur) === sent ? draftFrom(saved) : cur));
      if (readDraft(fleetId)?.ruleId === saved.id) dropKept();
      const how = saved.mode === "enforce" ? (saved.response === undefined || saved.response === "block" ? "blocking" : "on") : saved.mode === "watch" ? "in Watch" : "off";
      const onRole = saved.roleId ? roles?.find((x) => x.id === saved.roleId) : undefined;
      // A job role's rule has no Undo here: its agents follow the role, and a move is changed back in Who.
      showToast(`Saved. ${RULE_LABELS[saved.ruleType]} is ${how} for ${onRole ? `job role ${onRole.name}` : whoFor(saved.appliesTo)}.`, rule.roleId || saved.roleId ? undefined : () => live.current.undoSaved(rule, saved));
      void fetchData();
    } catch (e) {
      if (e instanceof WhiteRoomApiError && e.status === 409) {
        // The edit was made on the old rule: it goes, so the next Save can't overwrite the other change.
        setError("This rule changed somewhere else, so your edit wasn’t saved. It’s been reloaded: make your change again.");
        void fetchData().then((ok) => { if (ok && selectedRef.current === rule.id) { setDraft(null); dropKept(); } });
      } else {
        // A domain the engine refused (a public suffix, an IP address…), in the editor's plain words.
        handleError(e, "save the rule", rule.ruleType === "send_limit" ? domainRefusal : undefined);
        void fetchData();
      }
    } finally {
      setSaving(false);
    }
  };

  // Not optimistic: a failed delete keeps the rule, and the person's place, as they were.
  // Any rule can go, the last of its type too: Add rule brings a type back. Undo adds it back in Watch.
  const remove = async (rule: GovernanceRule, message = `Removed the ${RULE_LABELS[rule.ruleType]} rule.`) => {
    setDialog(null);
    setError(null);
    setSaving(true);
    try {
      await governanceDeleteRule(fleetId, rule.id, authKey);
      setRules((rs) => rs.filter((r) => r.id !== rule.id));
      if (selectedRef.current === rule.id) { setSelectedId(null); setDraft(null); }
      // A hidden Keywords or domain list can't be added back, so there's no Undo for it.
      showToast(message, listHidden(rule) ? undefined : () => live.current.restore(rule));
      void fetchData();
    } catch (e) { handleError(e, "remove the rule"); void fetchData(); }
    finally { setSaving(false); }
  };

  const add = async (ruleType: GovernanceRuleType) => {
    setAdding("busy");
    setError(null);
    try {
      // "Block tools" starts with the fleet's delete-looking tools picked, when its tools are known.
      // Tools already read are used as they are; else the read gets 2 s, then the rule is added as before.
      // "Limit where tools can send data" starts the same way, with the tools that look like they send;
      // "Flag sends after outside content" with those that look like they read, and those that send.
      // "Stop agents deleting data" with the tools that look like they run commands or SQL.
      const flow = ruleType === "outside_then_send";
      const deletion = ruleType === "data_deletion";
      const tools = ruleType === "tool_list" || ruleType === "send_limit" || flow || deletion ? (fleetTools.length ? fleetTools : await within(TOOLS_WAIT_MS, readFleetTools(), [])) : [];
      const picked = ruleType === "tool_list" ? deleteLookingTools(tools) : ruleType === "send_limit" ? sendLookingTools(tools) : deletion ? commandLookingTools(tools) : [];
      const readPicked = flow ? readLookingTools(tools) : [], sendPicked = flow ? sendLookingTools(tools) : [];
      const params = ruleType === "tool_list" && picked.length > 0 ? { blockedTools: picked } : ruleType === "send_limit" ? { tools: picked, domains: [] }
        : flow ? { readTools: readPicked, sendTools: sendPicked } : deletion ? { commandTools: picked } : ruleType === "block_streak" ? { threshold: 3 } : ruleType === "trim_results" ? { keepRecent: 5, minTokens: 50_000 } : ruleType === "model_route" ? { ladder: [] } : undefined;
      // New rules start in Watch; while viewing one agent, they start for that agent. A data rule
      // starts on Only alert me, the engine's default for it (DLP spec 5.2); Outside content, then
      // send data has no other response (5.3). Repeated blocks and Old tool results start on the
      // engine's own defaults, sent in full: Pause where the fleet has it, and notify (its fixed value).
      const { rule } = await governanceCreateRule(fleetId, {
        ruleType, mode: "watch", ...((ruleType === "send_limit" || flow || ruleType === "trim_results" || ruleType === "model_route") && { response: "notify" as const }),
        ...(ruleType === "block_streak" && { response: govV1 ? "pause" as const : "notify" as const }), ...(params && { params }),
        // Model routing never covers all agents (the engine refuses it): it starts for the agent in view, else for none until one is picked.
        ...(agentFilter ? { appliesTo: [agentFilter] } : ruleType === "model_route" ? { appliesTo: [] } : {}),
      }, authKey);
      setRules((rs) => [...rs, rule]);
      setAdding("closed");
      if (suggestionRec) router.replace(withParams({ rec: null }));
      focusEditor.current = true;
      setJustAdded(rule.id);
      setSelectedId(rule.id);
      setDraft(draftFrom(rule));
      setNotice(null);
      if (picked.length || readPicked.length || sendPicked.length) showToast(`${RULE_LABELS[ruleType]} rule added in Watch. Check its tools.`);
      // With no tools it reads nothing: say so, since the rule looks added.
      else if (deletion || ruleType === "step_order") showToast(`${RULE_LABELS[ruleType]} rule added in Watch. Pick its tools.`);
      else if (ruleType === "arg_limit") showToast(`${RULE_LABELS[ruleType]} rule added in Watch. Pick its tool and field.`);
      void fetchData();
    } catch (e) { setAdding("closed"); handleError(e, "add the rule"); void fetchData(); }
  };

  // "Cover all agents": a copy of a Keywords rule for every agent, in Watch. The original stays.
  const coverAll = async (rule: GovernanceRule) => {
    setDialog(null);
    setSaving(true);
    setError(null);
    try {
      const { rule: created } = await governanceCreateRule(fleetId, {
        ruleType: "keyword", mode: "watch", response: rule.response, alsoNotify: rule.alsoNotify, params: rule.params, appliesTo: "all",
        description: `Added a copy of the ${RULE_LABELS.keyword} rule for all agents`,
      }, authKey);
      setRules((rs) => [...rs, created]);
      showToast(`${keywordsShort(rule.params as KeywordParams)} rule now covers all agents (Watch).`, () => live.current.undoAdded(created));
    } catch (e) { handleError(e, "add the rule for all agents"); }
    finally { setSaving(false); void fetchData(); }
  };

  /**
   * The allowlist suggestion: the models go into the fleet-wide allowlist (a new
   * one in Watch when there's none). Not for one agent only: the engine
   * applies every allowlist that covers an agent, so a copy for one agent can't
   * let a model through, and narrowing the original would take the allowlist
   * away from agents added later.
   */
  const addSuggestedAllowlist = async (models: string[]) => {
    if (saving) return;
    // An allowlist in Enforce would still refuse the models: a second one in Watch wouldn't help.
    // (The suggestion opens that one in the editor instead; this is for rules that changed meanwhile.)
    // The org's own allowlist is never the one changed here: suggestions work on the fleet's own rules.
    const blocking = blockingAllowlist(rules);
    if (blocking) { setDialog(null); openAllowlistWith(blocking, models); return; }
    setDialog(null);
    setSaving(true);
    setAddingSuggestion(true);
    setError(null);
    setNotice(null);
    const description = "Added Model allowlist in Watch (suggested)";
    // A fleet-wide allowlist that isn't enforcing takes the models (and goes to Watch). Otherwise, a new rule.
    const target = suggestedAllowlistTarget(rules);
    try {
      if (!target) {
        const { rule: created } = await governanceCreateRule(fleetId, { ruleType: "model_allowlist", mode: "watch", params: { allowedModels: models }, description }, authKey);
        setRules((rs) => [...rs, created]);
        showToast("Added a Model allowlist in Watch.", () => live.current.undoAdded(created));
      } else {
        const prev = (target.params as ModelAllowlistParams).allowedModels;
        const { rule: updated } = await governanceUpdateRule(fleetId, target.id, { mode: "watch", params: { allowedModels: [...models.filter((m) => !prev.includes(m)), ...prev] }, description, ifVersion: target.version }, authKey);
        const added = models.filter((m) => !prev.includes(m));
        setRules((rs) => rs.map((x) => (x.id === updated.id && updated.version >= x.version ? updated : x)));
        // The rule's version moved: an open editor on it reopens from the saved rule.
        if (selectedRef.current === target.id) setDraft(null);
        // Undo goes the way every saved change's Undo does: same checks, only what this changed.
        showToast(added.length ? `${added.join(", ")} allowed for all agents.` : "Turned your Model allowlist on in Watch.", () => live.current.undoSaved(target, updated));
      }
    } catch (e) {
      // Nothing was saved, so an open editor on that allowlist keeps its edits.
      if (e instanceof WhiteRoomApiError && e.status === 409) setError("Your Model allowlist changed somewhere else, so the suggestion wasn’t added. It’s been reloaded: try again.");
      else handleError(e, "add the suggested allowlist");
    }
    // Busy until the list reloads and the suggestion goes, so a second click can't add another rule.
    try { await fetchData(); } finally { setSaving(false); setAddingSuggestion(false); }
  };

  // An allowlist in Enforce takes the models through the editor: Save says what it loosens and asks first.
  const openAllowlistWith = (target: GovernanceRule, models: string[]) => guard(() => {
    const prev = (target.params as ModelAllowlistParams).allowedModels;
    const missing = models.filter((m) => !prev.includes(m));
    if (suggestionRec) router.replace(withParams({ rec: null }));
    focusEditor.current = true;
    setSelectedId(target.id);
    setDraft({ ...draftFrom(target), params: { allowedModels: [...prev, ...missing] } });
    setError(null);
    setNotice(`${missing.join(", ")} is added below. Save to allow it; you’ll confirm first.`);
  });

  // Every toast Undo asks about an unsaved edit first, as opening another rule does.
  live.current = { undoSaved, restore: (r) => guard(() => void restore(r)), undoAdded: (r) => guard(() => void undoAdded(r)), guard };

  /** Shows one agent's rules (null: all); an open rule that isn't among them closes. */
  const changeAgent = (agent: string | null) => {
    router.replace(withParams({ agent }));
    const open = rules.find((r) => r.id === selectedRef.current);
    if (open && !rulesFor([open], agent).length) { setSelectedId(null); setDraft(null); }
  };

  // ── What the page shows ─────────────────────────────────────────
  const shown = useMemo(() => rulesFor(rules, agentFilter), [rules, agentFilter]);
  const groups = useMemo(() => ruleGroups(shown), [shown]);
  /** Every rule on each job role, whatever its mode, for the role panel. */
  const roleRules = useMemo(() => rulesByRole(rules), [rules]);
  const canStop = stopping(shown);
  // The page's suggestions act on the fleet's own rules only: never Remove an org rule.
  const fleetOwnShown = useMemo(() => ownRules(shown), [shown]);
  const overlap = spendOverlap(fleetOwnShown);
  const neverFirst = (r: GovernanceRule) => (overlap?.never.id === r.id ? money(overlap.first.params as SpendCapParams) : null);
  // Viewing one agent: that agent's rule actions, to match the rules shown.
  const counts = actions ? tallyFromRuleActions(agentFilter ? actions.byAgent[agentFilter] ?? NO_ACTIONS : actions.totals) : null;
  const typeCount = (t: GovernanceRuleType) => rules.filter((r) => r.ruleType === t).length;
  /** A rule's own counts over the last 7 days, when the engine sends them. */
  const weekOf = (r: GovernanceRule): RuleActionCounts | undefined =>
    actions?.byRuleId ? actions.byRuleId[r.id] ?? NO_ACTIONS : typeCount(r.ruleType) === 1 && actions?.byRule ? actions.byRule[r.ruleType] ?? NO_ACTIONS : undefined;
  const wouldOf = (r: GovernanceRule) => wouldActs[`${r.id}@${r.version}`] ?? null;

  // Suggestions, each one line with its button.
  // One scope for every suggestion: the rules shown (all, or those covering the picked agent).
  const allowlistSuggestion = suggestions.onlyModels && !shown.some((r) => r.ruleType === "model_allowlist" && r.mode !== "off"
    && suggestions.onlyModels!.every((m) => (r.params as ModelAllowlistParams).allowedModels.includes(m))) ? suggestions.onlyModels : null;
  // An allowlist in Enforce that leaves the models out is the one to change (in the editor); else one that isn't blocking.
  const allowlistBlocking = allowlistSuggestion ? blockingAllowlist(shown) : undefined;
  const allowlistTarget = allowlistSuggestion ? allowlistBlocking ?? suggestedAllowlistTarget(shown) : undefined;
  const allowlistMissing = allowlistTarget ? allowlistSuggestion!.filter((m) => !(allowlistTarget.params as ModelAllowlistParams).allowedModels.includes(m)) : [];
  // Who the allowlist caught since its last change: one agent can have the model just for itself.
  const allowCaught = allowlistTarget && allowlistTarget.mode === "watch" ? Object.entries(wouldOf(allowlistTarget)?.byAgent ?? {}).filter(([, n]) => n > 0) : [];
  const dups = duplicateRules(fleetOwnShown);
  const kwGaps = keywordGaps(shown, agents);
  const suggestionCount = kwGaps.length + dups.length + (overlap ? 1 : 0) + (allowlistSuggestion ? 1 : 0) + (suggestions.noCaching ? 1 : 0);
  // The warning-type ones (the amber triangle): Suggestions opens for these alone.
  const suggestionWarnings = kwGaps.length + dups.length + (overlap ? 1 : 0);
  const suggestionsShown = suggOpen ?? suggestionWarnings > 0;

  // Each covered agent's own daily spend, beside a dollars-a-day cap for specific agents.
  const spendAgents = draft && draft.ruleType === "spend_cap" && (draft.params as SpendCapParams).unit === "dollars" && (draft.params as SpendCapParams).scope === "day" && draft.appliesTo !== "all"
    ? draft.appliesTo.slice(0, 3) : [];
  const spendKey = spendAgents.join("\n");
  // Each agent is read once per fleet; an answer for a fleet no longer shown is dropped.
  const spendAsked = useRef(new Set<string>());
  useEffect(() => {
    for (const a of spendKey ? spendKey.split("\n") : []) {
      // Keyed by fleet, so another fleet's agent of the same name is read again.
      const key = `${fleetId}:${a}`;
      if (spendAsked.current.has(key)) continue;
      spendAsked.current.add(key);
      const forFleet = fleetId;
      performanceAgent(fleetId, a, SUGGESTION_HOURS, authKey)
        .then((p) => { if (fleetRef.current === forFleet) setAgentSpend((m) => ({ ...m, [a]: averageDailySpend(p, SUGGESTION_HOURS / 24) })); },
          // A failed read is asked again the next time the rule is opened.
          () => { spendAsked.current.delete(key); });
    }
  }, [spendKey, fleetId, authKey]);
  useEffect(() => { spendAsked.current = new Set(); setAgentSpend({}); setAgentCalls({}); }, [fleetId]);

  // Before Enforce on an allowlist: each caught agent's calls over the same time, to see if it would lose all of them.
  const enforceRule = dialog?.kind === "enforce" ? dialog.rule : null;
  const enforceWould = enforceRule ? wouldOf(enforceRule) : null;
  useEffect(() => {
    if (!enforceRule || enforceRule.ruleType !== "model_allowlist" || !enforceWould?.since || enforceWould.unversioned) return;
    let cancelled = false;
    const hours = Math.min(SUGGESTION_HOURS, Math.max(1, Math.ceil((Date.now() - Date.parse(enforceWould.since)) / HOUR_MS)));
    for (const [a, n] of Object.entries(enforceWould.byAgent).slice(0, 5)) {
      if (!n) continue;
      performanceAgent(fleetId, a, hours, authKey).then((p) => { if (!cancelled && !p.error) setAgentCalls((m) => ({ ...m, [callsKey(enforceRule, enforceWould.since!, a)]: p.totals.calls })); }, () => {});
    }
    return () => { cancelled = true; };
  }, [enforceRule, enforceWould, fleetId, authKey]);

  const modeTag = (r: GovernanceRule) => {
    if (notSetUp(r)) return <span className="ctl-mtag is-off">Not set up</span>;
    if (r.mode === "off") return <span className="ctl-mtag is-off">{MODE_LABEL.off}</span>;
    if (r.mode === "watch") return <span className="ctl-mtag">{MODE_LABEL.watch}</span>;
    return <span className={`ctl-mtag${r.response === "notify" ? "" : " is-block"}`}>{suspended(r) ? SUSPENDED_TAG : modeTagText(r)}</span>;
  };

  const countCtx = (r: GovernanceRule): RowCountCtx => ({ byRuleId: actions?.byRuleId, byRuleType: actions?.byRule, onlyOfItsType: typeCount(r.ruleType) === 1, wouldAct: wouldOf(r), agent: agentFilter, neverFirst: neverFirst(r) });
  // Each card's count bars, scaled to the largest count in that card. None with an agent picked (rowMeter).
  type Meters = ReturnType<typeof rowMeters>;
  const row = (r: GovernanceRule, showScope = false, key: string = r.id, meters?: Meters) => {
    const c = ruleCondition(r);
    // A long list is counted on the row; its full text stays for screen readers and in the editor.
    const short = ruleConditionShort(r);
    const cond = (x: { pre: string; val: string; post: string }) => <>{x.pre}{x.val && <span style={{ fontFamily: FONT_MONO }}>{x.val}</span>}{x.post}</>;
    const count = rowCount(r, countCtx(r));
    const bar = meters?.byId[r.id];
    const org = isOrg(r);
    // The fleet's own cap beside the org's (and its department's): which one applies.
    const note = orgOn && !org ? orgCapNote(r, rules, orgShown?.sources) : null;
    return (
      <button key={key} type="button" className={`ctl-row${r.id === selectedId ? " is-on" : ""}${r.mode === "enforce" ? " is-block" : ""}`} onClick={() => openRule(r.id)} disabled={saving} aria-pressed={r.id === selectedId}>
        <span className="ctl-row__main">
          {org ? <span className="ctl-cap ctl-org-name">{RULE_LABELS[r.ruleType]} <SourceTag source={sourceOf(r)} /></span> : <span className="ctl-cap">{RULE_LABELS[r.ruleType]}</span>}
          {short
            ? <span title={c.pre + c.val + c.post}><span aria-hidden="true">{cond(short)}</span><span className="wr-sr-only">{c.pre + c.val + c.post}</span></span>
            : <span>{cond(c)}</span>}
          {note && <span className="ctl-row__note">{note}</span>}
        </span>
        {showScope && <span className="ctl-cap">{r.appliesTo === "all" ? "All agents" : r.appliesTo.join(", ")}</span>}
        <span className="ctl-row__side">
          <RuleCategory type={r.ruleType} />
          <span className="ctl-row__state">
            {bar !== undefined && <RowMeter value={bar} max={meters!.max} token={routes(r) ? "chart-3" : r.mode === "enforce" ? "chart-1" : "chart-neutral"} />}
            {count.text && (count.label
              ? <span className={`ctl-row__count is-${count.tone}`} title={count.label}><span aria-hidden="true">{count.text}</span><span className="wr-sr-only">{count.label}</span></span>
              : <span className={`ctl-row__count is-${count.tone}`}>{count.text}</span>)}
            {modeTag(r)}
            {org
              ? <span className="ctl-row__lock" title={setBy(orgShown?.orgName ?? null, sourceOf(r))}><Icon name="lock" size={13} /><span className="wr-sr-only">{setBy(orgShown?.orgName ?? null, sourceOf(r))}</span></span>
              : <span className="ctl-row__chev" aria-hidden="true"><Icon name="chevronDown" size={12} strokeWidth={2.5} /></span>}
          </span>
        </span>
      </button>
    );
  };

  // `fold`: the title becomes a button that closes the card's body; closed, the line under it says what's inside.
  const card = (title: React.ReactNode, sub: React.ReactNode, body: React.ReactNode, extra?: React.ReactNode, label?: string, fold?: { id: string; open: boolean; toggle: () => void; closed: React.ReactNode }) => (
    <section className="wr-panel ctl-card" aria-label={label}>
      <div className="ctl-card__head">
        <div style={{ minWidth: 0 }}>
          <h2 className="wr-panel__title ctl-card__title">
            {fold
              ? <button type="button" className="ctl-fold" aria-expanded={fold.open} aria-controls={fold.id} onClick={fold.toggle}>{title}</button>
              : title}
          </h2>
          {(fold && !fold.open ? fold.closed : sub) && <p className="ctl-cap" style={{ margin: "2px 0 0" }}>{fold && !fold.open ? fold.closed : sub}</p>}
        </div>
        {extra}
      </div>
      {fold ? <div id={fold.id} hidden={!fold.open}>{fold.open && body}</div> : body}
    </section>
  );

  const offCount = groups.off.length + groups.unset.length;
  const offSub = [groups.off.length ? `${groups.off.length} off` : "", groups.unset.length ? `${groups.unset.length} not set up: ${[...new Set(groups.unset.map((r) => RULE_LABELS[r.ruleType].toLowerCase()))].join(", ")}` : ""].filter(Boolean).join(" · ");
  // Closed rows (the shared one, as on the agent page): the summary says what is inside; the rows are drawn only while open.
  const offCard = (
    <Disclosure id="ctl-rules-off" title="Off and not set up" summary={offCount ? `${offCount} · ${offSub}` : "Every rule is on."} open={offOpen} onToggle={() => setOffOpen((v) => !v)} flush={offCount > 0}>
      {offOpen && (offCount ? <div className={set.rows}>{groups.off.concat(groups.unset).map((r) => row(r, true))}</div> : <p className="ctl-cap" style={{ margin: 0 }}>Every rule is on.</p>)}
    </Disclosure>
  );

  const skippedCard = skippedRules.length > 0 && (
    // The engine can't say which agents a rule it doesn't know covered, so these aren't filtered.
    <Disclosure id="ctl-rules-skipped" title="Not running" summary={`${skippedRules.length} · Not running on this engine version${agentFilter ? " · For the whole fleet, whichever agent is picked." : ""}`} open={skippedOpen} onToggle={() => setSkippedOpen((v) => !v)} flush>
      {skippedOpen && <div className={set.rows}>{skippedRules.map((r) => (
        <div key={r.id} className="ctl-row ctl-row--static">
          <span className="ctl-row__main"><span>{isKnownRuleType(r.ruleType) ? RULE_LABELS[r.ruleType] : UNKNOWN_RULE}</span></span>
          <span className="ctl-cap">Not running on this engine version</span>
          {Object.hasOwn(MODE_LABEL, r.mode) && <span className="ctl-mtag is-off">{MODE_LABEL[r.mode as GovernanceRule["mode"]]}</span>}
        </div>
      ))}</div>}
    </Disclosure>
  );

  const unknownShown = rulesFor(unknownRules, agentFilter);
  const unknownModes = (["enforce", "watch", "off"] as const).map((m) => [unknownShown.filter((r) => r.mode === m).length, MODE_LABEL[m]] as const).filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`).join(" · ");
  const unknownCard = unknownShown.length > 0 && (
    <Disclosure id="ctl-rules-other" title="Other rules" summary={[String(unknownShown.length), ...(unknownModes ? [unknownModes] : [])].join(" · ")} open={otherOpen} onToggle={() => setOtherOpen((v) => !v)} flush>
      {otherOpen && <div className={set.rows}>{unknownShown.map((r) => (
        <div key={r.id} className="ctl-row ctl-row--static">
          <span className="ctl-row__main"><span>{UNKNOWN_RULE}</span></span>
          <span className="ctl-cap">{r.appliesTo === "all" ? "All agents" : r.appliesTo.join(", ")}</span>
          <span className={`ctl-mtag${r.mode === "off" ? " is-off" : ""}`}>{MODE_LABEL[r.mode]}</span>
        </div>
      ))}</div>}
    </Disclosure>
  );

  /** What a card's rows and counts are now: its bars are lined up again only when this changes. */
  const meterKey = (rs: GovernanceRule[], meters: Meters) => rs.map((r) => `${r.id}@${r.version}:${rowCount(r, countCtx(r)).text}:${meters.byId[r.id] ?? ""}`).join("|");
  const allMeters = rowMeters(groups.all, countCtx);
  const ownMeters = rowMeters(groups.byAgent.flatMap((g) => g.rules), countCtx);
  const ownEnforce = groups.byAgent.flatMap((g) => g.rules).filter((r) => r.mode === "enforce").length;
  const ownWords = groups.byAgent.length ? `Only ${groups.byAgent.map((g) => g.agent).join(", ")} ${groups.byAgent.length > 1 ? "have" : "has"} extra rules${ownEnforce ? ` · ${ownEnforce} ${MODE_LABEL.enforce}` : ""}` : "No agent has extra rules.";
  const ownShown = ownOpen ?? false;
  const rolesCard = (() => {
    if (!roles) return null;
    const mine = agentFilter ? roleOfAgent(roles, agentFilter) : null;
    const theirs = agentFilter ? (mine ? [mine] : []) : roles;
    return theirs.length > 0 ? <RolesByRoleCard roles={theirs} rules={groups.byRole} row={(r, key) => row(r, false, key)} onManage={(id) => showRoles({ kind: "role", roleId: id })} open={rolesOpen} onToggle={() => setRolesOpen((v) => !v)} /> : null;
  })();
  const orgAllCount = groups.all.filter(isOrg).length;
  // The rules that are on, open: for all agents, or the picked agent's own with the rules for all agents folded under them.
  const openLists = !agentFilter ? (
    <>
      {card("Rules for all agents", groups.all.length ? `New agents get these too.${orgAllCount ? ` ${orgAllCount} set by ${orgShown?.orgName ?? "your organization"}, marked Org.` : ""}` : "No rules cover every agent.", <MeterColumn signature={meterKey(groups.all, allMeters)}>{groups.all.map((r) => row(r, false, r.id, allMeters))}</MeterColumn>, undefined, undefined,
        groups.all.length ? { id: "ctl-rules-all", open: allOpen, toggle: () => setAllOpen((v) => !v), closed: modeCount(groups.all) } : undefined)}
      {rolesCard}
    </>
  ) : (
    <>
      {(() => {
        const mine = groups.byAgent.find((g) => g.agent === agentFilter)?.rules ?? [];
        return card(<>Only for <span style={{ fontFamily: FONT_MONO }}>{agentFilter}</span></>, mine.length ? modeCount(mine) : "No extra rules. Covered by the rules for all agents.",
          mine.length ? <div>{mine.map((r) => row(r))}</div> : (
            <div className="ctl-row ctl-row--static">
              <span className="ctl-cap" style={{ flex: "1 1 240px" }}>This agent follows the rules for all agents below.</span>
              <Button size={32} onClick={() => guard(() => setAdding("open"))}>Add a rule for {agentFilter}</Button>
            </div>
          ));
      })()}
      {rolesCard}
      <Disclosure id="ctl-rules-also" title={`Also covered by ${groups.all.length} ${groups.all.length === 1 ? "rule" : "rules"} for all agents`} summary={modeCount(groups.all)} open={alsoOpen} onToggle={() => setAlsoOpen((v) => !v)} flush>
        {alsoOpen && <div className={set.rows}>{groups.all.map((r) => row(r))}</div>}
      </Disclosure>
    </>
  );
  // The rest of the rules, each list behind its own closed row.
  const closedLists = (
    <>
      {!agentFilter && (
        <Disclosure id="ctl-rules-own" title="Rules for specific agents" summary={ownWords} open={ownShown} onToggle={() => setOwnOpen(!ownShown)} flush={groups.byAgent.length > 0}>
          {ownShown && (groups.byAgent.length ? (
            <div className={set.rows}>
              <MeterColumn signature={groups.byAgent.map((g) => `${g.agent}=${meterKey(g.rules, ownMeters)}`).join("/")}>{groups.byAgent.map((g) => (
                <div key={g.agent}>
                  <div className="ctl-owner">
                    <Link href={`/agents/${encodeURIComponent(g.agent)}`} style={{ fontFamily: FONT_MONO }}>{g.agent}</Link>
                    <span className="ctl-cap">{g.rules.length} {g.rules.length === 1 ? "rule" : "rules"}</span>
                  </div>
                  {g.rules.map((r) => row(r, false, `${g.agent}:${r.id}`, ownMeters))}
                </div>
              ))}</MeterColumn>
            </div>
          ) : <p className="ctl-cap" style={{ margin: 0 }}>A rule that covers only some agents shows here.</p>)}
        </Disclosure>
      )}
      {offCard}{unknownCard}{skippedCard}
    </>
  );
  const hasLists = !(rules.length === 0 && unknownShown.length === 0 && skippedRules.length === 0);

  // Fleet settings: Model routing (one switch for the fleet, where the engine offers routing; not while the list is
  // narrowed to one agent, since it sets every agent) and One key per agent (where the rule applies).
  const routeRow = !agentFilter && !!ruleTypes?.includes("model_route");
  const keyRow = !!oneKey.data?.applies;
  // Each setting is a closed row that says its mode now; it opens when it has a step waiting.
  const routeMode = routeRow ? switchMode(rules) : null;
  const routeMore = routeMode && routeMode !== "off" ? agentsAdded(switchSteps(routeMode, routePlan, rules), rules).length : 0;
  const routeSetShown = routeSetOpen ?? routeMore > 0;
  const keyData = oneKey.data;
  const keyReady = keyData?.mode === "watch" && !!oneKey.readiness?.ready;
  const keySetShown = keySetOpen ?? keyReady;
  const keyUnbound = keyData?.summary?.recorded ? keyData.summary.unboundCalls : 0;
  // Once a row has opened for attention it stays open: acting inside it (Add them, Enforce) clears the trigger, and the row
  // shouldn't shut under the pointer. Suggestions likewise, after Remove one.
  useEffect(() => { if (routeSetOpen === null && routeMore > 0) setRouteSetOpen(true); }, [routeSetOpen, routeMore]);
  useEffect(() => { if (keySetOpen === null && keyReady) setKeySetOpen(true); }, [keySetOpen, keyReady]);
  useEffect(() => { if (suggOpen === null && suggestionWarnings > 0) setSuggOpen(true); }, [suggOpen, suggestionWarnings]);
  const keyNote = keyData ? [`now ${MODE_LABEL[keyData.mode]}`, ...(keyUnbound > 0 ? [`${keyUnbound.toLocaleString("en-US")} ${plural(keyUnbound, "call")} without own key`] : []), ...(keyReady ? ["Enforce ready"] : [])].join(" · ") : "";

  const lead = leadCounts(shown);
  const warnIcon = <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" style={{ flex: "none", color: "var(--warn)" }}><path d="M9 2l7.5 13h-15z" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M9 7v4M9 13v.5" stroke="currentColor" strokeWidth="1.6" /></svg>;
  const infoIcon = <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" style={{ flex: "none", color: "var(--tx2)" }}><circle cx="9" cy="9" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M9 8v5M9 5.5v.5" stroke="currentColor" strokeWidth="1.6" /></svg>;
  const mono = (t: string) => <span style={{ fontFamily: FONT_MONO }}>{t}</span>;
  const suggestion = (key: string, icon: React.ReactNode, text: React.ReactNode, action: React.ReactNode) => (
    <div key={key} className="ctl-row ctl-row--static ctl-sugg">{icon}<span className="ctl-sugg__text">{text}</span>{action}</div>
  );

  // One card for both settings. Where it sits is decided where the page is laid out.
  const fleetCard = (routeRow || keyRow) && (
    <section className="wr-panel ctl-card" aria-labelledby="ctl-fleet-settings">
      <div className="ctl-card__head">
        <div style={{ minWidth: 0 }}>
          <h2 id="ctl-fleet-settings" className="wr-panel__title ctl-card__title">Fleet settings</h2>
          <p className="ctl-cap" style={{ margin: "2px 0 0" }}>These cover every agent. They are not rules.</p>
        </div>
      </div>
      <div className={set.fold}>
        {routeRow && (
          <Row heading id="ctl-set-route" controls="ctl-set-route-body" label={RULE_LABELS.model_route}
            note={`now ${routeMode ? MODE_LABEL[routeMode] : "Mixed"}${routeMore ? ` · ${routeMore} more ${plural(routeMore, "agent")} can be added` : ""}`}
            open={routeSetShown} onToggle={() => setRouteSetOpen(!routeSetShown)}>
            <RouteSwitch rules={rules} plan={routePlan} routeEnforce={routeEnforce} busy={saving}
              onSwitch={(m) => guard(() => void switchRouting(m))} onChoose={() => guard(chooseRouting)} />
          </Row>
        )}
        {keyRow && (
          <Row heading id="ctl-set-key" controls="ctl-set-key-body" label="One key per agent" note={keyNote}
            open={keySetShown} onToggle={() => setKeySetOpen(!keySetShown)}>
            <OneKeySetting data={oneKey.data} note={oneKey.note} readiness={oneKey.readiness} busy={oneKey.busy} onChange={oneKey.change} />
          </Row>
        )}
      </div>
    </section>
  );

  const recent = history.slice(0, 6);
  const edited = selected && draft ? selected : null;

  return (
    <OrgBaselineViewCtx.Provider value={orgShown}>
    <div style={{ display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0, flex: 1 }}>
      <div className="wr-page-body ctl-body">
        <div className="ctl-layout">
          <div className="ctl-main">
            <PageHeader title="Controls" fleetId={fleetId} badge={listed ? <LiveStatus at={listedAt} failing={listFailed} /> : undefined}>
              <label className="ctl-cover-label" htmlFor="ctl-cover">Which rules cover</label>
              <span className="wr-select ctl-cover">
                <select id="ctl-cover" value={agentFilter ?? "all"} onChange={(e) => { const v = e.target.value; guard(() => changeAgent(v === "all" ? null : v)); }}>
                  {[{ value: "all", label: "All agents" }, ...(agentFilter && !agents.includes(agentFilter) ? [agentFilter] : []).concat(agents).map((a) => ({ value: a, label: a }))].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </span>
              {roles && <Button size={36} onClick={() => showRoles(rolesView ? null : { kind: "list" })} aria-expanded={!!rolesView}>Job roles</Button>}
              <Button variant="primary" size={36} onClick={() => guard(() => setAdding("open"))}>Add rule</Button>
            </PageHeader>

            {!listed ? (
              error ? (
                <section className="wr-panel ctl-card ctl-state" role="alert">
                  <p style={{ margin: 0, fontWeight: 600 }}>Couldn’t load your rules.</p>
                  <p className="ctl-cap" style={{ margin: 0 }}>Nothing has changed. Check your connection and try again.</p>
                  <Button onClick={() => { setError(null); setLoaded(false); void fetchData(); }} style={{ alignSelf: "flex-start" }}>Try again</Button>
                </section>
              ) : <p className="ctl-cap" role="status" style={{ margin: 0 }}>Loading your rules…</p>
            ) : (
              <>
                {error && !selected && <Banner variant="error" actions={<Button variant="ghost" size={28} onClick={() => setError(null)}>Dismiss</Button>}>{error}</Banner>}
                {notice && !selected && <Banner variant="info" icon="check" actions={<Button variant="ghost" size={28} onClick={() => setNotice(null)}>Dismiss</Button>}>{notice}</Banner>}

                {hasLists && !edited && <p className="ctl-cap ctl-phone-hint">Tap a rule to edit it. New rules start in Watch.</p>}
                {/* Only when some active rule doesn't stop calls: a fleet whose one rule stops calls is fine. */}
                {rules.length > 0 && canStop.length <= 1 && shown.some((r) => r.mode !== "off" && !canStop.includes(r)) && (
                  <p className="ctl-amber">
                    {canStop.length === 0
                      // The modes count only rules that are set up: with none, the line ends at its first sentence.
                      ? <><strong>No rule blocks yet.</strong>{modesWithoutBlock(lead) && ` ${modesWithoutBlock(lead)}`}</>
                      : <><strong>Only 1 rule blocks</strong>, and {blocksWhen(canStop[0])}.</>}
                  </p>
                )}

                {/* The first row: the rules shown by mode now, and what they matched in the last 7 days. None with no rules. */}
                {rules.length > 0 && <RuleFigures lead={lead} tally={counts} loading={!actionsDone} />}

                {/* Above Suggestions and the rule lists, so Model routing is found without scrolling past them. With one agent picked, that agent's rules come first. */}
                {!agentFilter && fleetCard}

                {suggestionCount > 0 && (
                  <Disclosure id="gov-suggestions" title="Suggestions" flush tone={suggestionWarnings ? "warn" : undefined}
                    summary={`${suggestionCount}${suggestionWarnings ? ` · ${suggestionWarnings} ${plural(suggestionWarnings, "warning")}` : ""}`}
                    open={suggestionsShown} onToggle={() => setSuggOpen(!suggestionsShown)}>
                    {kwGaps.map((r) => suggestion(`kw:${r.id}`, warnIcon,
                      <>{keywordsShort(r.params as KeywordParams)} rule covers only {r.appliesTo === "all" ? "" : r.appliesTo.length > 2 ? `${r.appliesTo.length} agents` : r.appliesTo.join(", ")} ({r.appliesTo === "all" ? 0 : r.appliesTo.length} of {agents.length}).</>,
                      <Button onClick={() => guard(() => setDialog({ kind: "kwall", rule: r }))} disabled={saving}>Cover all agents…</Button>))}
                    {dups.map((g) => suggestion(`dup:${g.keep.id}`, warnIcon,
                      <>{g.extra.length === 1 ? "Two" : g.extra.length + 1} identical {RULE_PLURAL[g.keep.ruleType]} ({ruleConditionText(g.keep).replace(/^./, (c) => c.toLowerCase())}).</>,
                      <Button onClick={() => guard(() => void remove(g.extra[g.extra.length - 1], `Duplicate ${RULE_LABELS[g.keep.ruleType]} rule removed.`))} disabled={saving}>Remove one</Button>))}
                    {overlap && suggestion("overlap", warnIcon,
                      <>{mono(money(overlap.never.params as SpendCapParams))} cap never triggers. The {mono(money(overlap.first.params as SpendCapParams))} cap catches it first.</>,
                      <Button onClick={() => guard(() => setDialog({ kind: "remove", rule: overlap.never }))} disabled={saving}>Remove {money(overlap.never.params as SpendCapParams)} cap</Button>)}
                    {allowlistSuggestion && suggestion("allow", infoIcon,
                      allowlistTarget && allowlistMissing.length
                        ? <>Allowlist is missing {mono(allowlistMissing.join(", "))}, used in the last 14 days.</>
                        : allowlistTarget
                        ? <>Your Model allowlist is off. It has every model your fleet used in the last 14 days.</>
                        : <>Your fleet used only {mono(allowlistSuggestion.join(", "))} in the last 14 days. An allowlist with {allowlistSuggestion.length === 1 ? "it" : "them"} would catch every other model.</>,
                      <Button busy={addingSuggestion} busyLabel="Adding…" disabled={saving} onClick={() => (allowlistBlocking ? openAllowlistWith(allowlistBlocking, allowlistSuggestion) : guard(() => setDialog({ kind: "allow", models: allowlistSuggestion })))}>
                        {allowlistTarget && allowlistMissing.length ? "Add to allowlist…" : allowlistTarget ? "Turn on in Watch…" : "Add allowlist…"}
                      </Button>)}
                    {suggestions.noCaching && suggestion("cache", infoIcon,
                      <>None of your fleet’s input is cached, so agents pay full price for repeated context. Caching is turned on in your client.</>,
                      <a href="https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching" target="_blank" rel="noopener noreferrer" className="wr-btn wr-btn--secondary wr-btn--h32">How to turn on caching</a>)}
                  </Disclosure>
                )}

                {orgShown?.updating && <p className="ctl-cap" role="status" style={{ margin: 0 }}>{orgShown.updating} is updating a rule; this page shows what is on the fleet now.</p>}
                {!hasLists ? (
                  <section className="wr-panel ctl-card ctl-state">
                    <h2 className="wr-panel__title ctl-card__title">No rules yet</h2>
                    <p className="ctl-cap" style={{ margin: 0 }}>Add a rule to record what your agents do. New rules start in Watch, so nothing is blocked until you say so.</p>
                    <Button variant="primary" onClick={() => guard(() => setAdding("open"))} style={{ alignSelf: "flex-start" }}>Add rule</Button>
                  </section>
                ) : openLists}

                {agentFilter && fleetCard}
                {hasLists && closedLists}
                {routeRow && routePlan && (
                  <Disclosure id="ctl-route-agents" title={ROUTE_BY_AGENT} summary={planCounts(routePlan)} open={routeOpen} onToggle={() => setRouteOpen((v) => !v)}>
                    {routeOpen && <RouteByAgent plan={routePlan} />}
                  </Disclosure>
                )}
                {keyRow && oneKey.data && (
                  <Disclosure id="ctl-key-agents" title={ONE_KEY_BY_AGENT} summary={oneKeySummary(oneKey.data, oneKey.readiness)} open={keyOpen} onToggle={() => setKeyOpen((v) => !v)}>
                    {keyOpen && <OneKeyByAgent data={oneKey.data} names={oneKey.names} note={oneKey.note} readiness={oneKey.readiness} busy={oneKey.busy} onRetire={oneKey.retire} />}
                  </Disclosure>
                )}
              </>
            )}

            <p className="ctl-cap" style={{ margin: 0 }}>Not covered: Claude Code signed in with OAuth.</p>
          </div>

          {suggestionRec ? (
            <aside aria-label="Suggested rule" className="wr-panel ctl-editor">
              <SuggestionDraft
                fleetId={fleetId}
                authKey={authKey}
                recId={suggestionRec}
                existingRule={rules.find((r) => r.sourceRecommendationId === suggestionRec) ?? null}
                onDone={(ruleId, message) => {
                  if (message) showToast(message);
                  router.replace(withParams({ rec: null }));
                  // Select the new rule only once the list that holds it has loaded.
                  void fetchData().then((ok) => { if (ok) { setSelectedId(ruleId); setDraft(null); } });
                }}
                onCancel={(maybeCreated) => { router.replace(withParams({ rec: null })); if (maybeCreated) void fetchData(); }}
              />
            </aside>
          ) : edited && draft && isOrg(edited) ? (
            <>
              <div className="gov-scrim" aria-hidden="true" onClick={() => openRule(null)} />
              <aside aria-label="Rule set by your organization" className="wr-panel ctl-editor is-sheet">
                <OrgRulePanel
                  key={edited.id}
                  rule={edited}
                  orgName={orgShown?.orgName ?? null}
                  source={sourceOf(edited)}
                  note={orgCapNote(edited, rules, orgShown?.sources)}
                  status={ruleStatus(edited, { week: weekOf(edited), wouldAct: wouldOf(edited), neverFirst: neverFirst(edited) })}
                  history={history.filter((h) => h.ruleId === edited.id)}
                  actors={actors}
                  onClose={() => openRule(null)}
                />
              </aside>
            </>
          ) : edited && draft ? (
            <>
              {/* Phones only (globals.css): the dimmed list above the sheet; tapping it goes back, as ‹ Controls does. */}
              <div className="gov-scrim" aria-hidden="true" onClick={() => openRule(null)} />
              <aside aria-label="Edit rule" className="wr-panel ctl-editor is-sheet">
                {notice && <Banner variant="info" icon="check" actions={<Button variant="ghost" size={28} onClick={() => setNotice(null)}>Dismiss</Button>}>{notice}</Banner>}
                <RuleEditor
                  fleetId={fleetId}
                  authKey={authKey}
                  key={edited.id}
                  rule={edited}
                  draft={draft}
                  onDraft={(d) => { setDraft(d); setError(null); }}
                  agents={agents}
                  roles={roles}
                  fleetTools={fleetTools}
                  onToolPicker={readFleetTools}
                  govV1={govV1}
                  heldReplies={heldReplies}
                  routeEnforce={routeEnforce}
                  procedureEnforce={procedureEnforce}
                  onResume={() => void resume(edited)}
                  onTryAgain={(agentId) => void tryAgain(edited, agentId)}
                  alertChannel={alertChannel}
                  history={history.filter((h) => h.ruleId === edited.id)}
                  actors={actors}
                  undoOf={undoOf}
                  fleetDailySpend={dailySpend}
                  agentSpend={spendAgents.flatMap((a) => (agentSpend[a] ? [{ agent: a, ...agentSpend[a]! }] : []))}
                  status={ruleStatus(edited, { week: weekOf(edited), wouldAct: wouldOf(edited), neverFirst: neverFirst(edited) })}
                  orgNote={orgOn ? orgCapNote(edited, rules, orgShown?.sources) : null}
                  ruleHistory={history}
                  startOpen={justAdded === edited.id || restoredEdit === edited.id}
                  onUndo={undo}
                  dirty={dirty}
                  error={error}
                  saving={saving}
                  onSave={() => save()}
                  onDiscard={() => { setDraft(draftFrom(edited)); setError(null); dropKept(); }}
                  onClose={() => openRule(null)}
                  onRemove={() => setDialog({ kind: "remove", rule: edited })}
                  seen={seenState}
                  onSeenRetry={() => setSeenTry((n) => n + 1)}
                  onStaged={(message) => showToast(message)}
                />
              </aside>
            </>
          ) : rolesView && roles ? (
            <JobRolesPanel
              view={rolesView}
              roles={roles}
              rules={roleRules}
              agents={agents}
              busy={roleBusy}
              onView={showRoles}
              onOpenRule={(id) => openRule(id)}
              onCreate={(name, note) => roleCall(() => roleCreate(fleetId, { name, note: note || undefined }, authKey), (res) => showRoles({ kind: "role", roleId: res.role.id }))}
              onSave={(id, name, note) => roleCall(() => roleUpdate(fleetId, id, { name, note }, authKey))}
              onDelete={(id) => roleCall(() => roleDelete(fleetId, id, authKey), () => { showRoles({ kind: "list" }); showToast("Job role deleted."); })}
              onAssign={(c) => roleCall(() => roleAssign(fleetId, { agentId: c.agentId, roleId: c.roleId, fromRole: c.fromRole, seenRules: c.seenRules }, authKey), () => showToast(c.roleId ? `${c.agentId} is in ${c.to!.name}.` : `${c.agentId} has no job role now.`))}
            />
          ) : (
            <aside aria-label="Rule details" className={`wr-panel ctl-editor is-empty${recent.length === 0 ? ' is-bare' : ''}`}>
              <h2 className="ctl-ed-title ctl-ed-pick">Select a rule to edit it</h2>
              <p className="ctl-cap ctl-ed-pick" style={{ margin: "-8px 0 8px" }}>New rules start in Watch.</p>
              {recent.length > 0 && <RecentChanges entries={recent} actors={actors} undoOf={undoOf} onUndo={undo} busy={saving} />}
            </aside>
          )}
        </div>
      </div>

      {toast && <Toast key={toast.id} message={toast.message} action={toast.undo ? { label: "Undo", onClick: toast.undo } : undefined} onClose={() => setToastState((t) => (t?.id === toast.id ? null : t))} />}

      <AddRuleDialog open={adding !== "closed"} busy={adding === "busy"} ruleTypes={ruleTypes} onPick={(t) => void add(t)} onCancel={() => setAdding("closed")} />

      <ChoiceDialog
        open={dialog?.kind === "enforce"}
        title={dialog?.kind === "enforce" ? actWords(dialog.next).title : ""}
        body={dialog?.kind === "enforce" ? <EnforcePreview rule={dialog.rule} next={dialog.next} wouldAct={wouldOf(dialog.rule)} week={weekOf(dialog.rule)} agentCalls={agentCalls} /> : null}
        busy={saving}
        cancelLabel={null}
        choices={[
          { label: dialog?.kind === "enforce" && dialog.rule.mode === "watch" ? "Keep watching" : "Cancel", onClick: cancelDialog },
          { label: dialog?.kind === "enforce" ? actWords(dialog.next).start : "", tone: "primary", onClick: () => { if (dialog?.kind === "enforce" && draft) void commit(dialog.rule, draft); } },
        ]}
        onCancel={cancelDialog}
      />
      <ChoiceDialog
        open={dialog?.kind === "downgrade"}
        title={dialog?.kind === "downgrade" ? actWords(dialog.rule).stopTitle : ""}
        body={dialog?.kind === "downgrade" ? (
          <>
            <p style={{ margin: "0 0 8px" }}><strong>{RULE_LABELS[dialog.rule.ruleType]}</strong> · {ruleConditionText(dialog.rule)}</p>
            <p style={{ margin: 0 }}>{trims(dialog.rule) ? `Requests from ${whoFor(dialog.next.appliesTo)} will go to the model unchanged.` : routes(dialog.rule) ? `Calls from ${whoFor(dialog.next.appliesTo)} will go to the model the agent asks for.` : (dialog.rule.response ?? "block") === "notify" ? `You won’t get alerts for ${whoFor(dialog.next.appliesTo)} any more.` : dialog.rule.ruleType === "block_streak" ? `It won’t ${dialog.rule.response === "stop" ? "stop" : "pause"} ${whoFor(dialog.next.appliesTo)} any more.` : `Matching calls will go through for ${whoFor(dialog.next.appliesTo)}.`} {dialog.next.mode !== "watch" ? "Nothing will be recorded." : trims(dialog.rule) ? "In Watch it changes nothing and records what it would have removed." : routes(dialog.rule) ? "In Watch it changes nothing and records the calls that could use a cheaper model." : dialog.rule.ruleType === "block_streak" ? "In Watch it only records what it would have done." : "They’ll still be recorded."} You can undo it.</p>
          </>
        ) : null}
        busy={saving}
        cancelLabel={null}
        choices={[
          { label: dialog?.kind === "downgrade" ? actWords(dialog.rule).keep : "", tone: "primary", onClick: cancelDialog },
          { label: `Switch to ${dialog?.kind === "downgrade" ? MODE_LABEL[dialog.next.mode] : ""}`, tone: "bad", onClick: () => { setDialog(null); save(true); } },
        ]}
        onCancel={cancelDialog}
      />
      <ChoiceDialog
        open={dialog?.kind === "narrow"}
        title="Who should this rule cover?"
        stacked
        body={dialog?.kind === "narrow" ? (
          <>
            <p style={{ margin: "0 0 4px" }}><strong>{RULE_LABELS[dialog.rule.ruleType]}</strong> · {ruleConditionText(dialog.rule)}</p>
            <p className="ctl-cap" style={{ margin: 0 }}>Today it covers all {agents.length} agents, and new agents get it too.</p>
            {dialog.reasons.length > 0 && <p className="ctl-cap" style={{ margin: "8px 0 0" }}>Moving it also saves your other changes: {dialog.reasons.join("; ")}.</p>}
          </>
        ) : null}
        busy={saving}
        choices={dialog?.kind === "narrow" && dialog.next.appliesTo !== "all" ? [
          { label: <>Keep it for everyone, and add a copy just for {dialog.role ? `job role ${dialog.role.name}` : dialog.next.appliesTo.join(", ")}</>, tone: "primary", onClick: () => { if (dialog?.kind === "narrow" && dialog.next.appliesTo !== "all") void copyFor(dialog.rule, dialog.next.appliesTo, dialog.role); } },
          { label: <>Move it to {dialog.role ? `job role ${dialog.role.name}` : dialog.next.appliesTo.join(", ")} only: {loseCount(agents, dialog.next.appliesTo)}</>, tone: "bad", onClick: () => { setDialog(null); save(true); } },
        ] : []}
        onCancel={cancelDialog}
      />
      <ChoiceDialog
        open={dialog?.kind === "allow"}
        title={dialog?.kind === "allow" ? (allowlistTarget && allowlistMissing.length ? `Allow ${allowlistMissing.join(", ")}?` : allowlistTarget ? "Turn on the Model allowlist?" : "Add a Model allowlist?") : ""}
        body={dialog?.kind === "allow" ? (
          allowlistTarget && allowlistMissing.length ? (
            <>
              <p style={{ margin: "0 0 8px" }}>
                {allowCaught.length
                  ? <>Since it was last changed, the allowlist caught {allowCaught.map(([a, n]) => <span key={a}><strong>{n.toLocaleString("en-US")} {n === 1 ? "call" : "calls"}</strong> from {mono(a)}</span>).reduce<React.ReactNode[]>((acc, el, i) => (i ? [...acc, ", ", el] : [el]), [])}. </>
                  : <>The allowlist hasn’t caught anything since it was last changed. </>}
                Calls to {mono(allowlistMissing.join(", "))} won’t be caught once {allowlistMissing.length === 1 ? "it’s" : "they’re"} allowed.
              </p>
              <p className="ctl-cap" style={{ margin: 0 }}>
                Applies to all agents{allowlistTarget.mode === "off" ? ", in Watch" : ""}. An allowlist can’t make an exception for one agent yet.
              </p>
            </>
          ) : allowlistTarget
            ? <p style={{ margin: 0 }}>It goes to Watch: it records calls to other models and blocks nothing.</p>
            : <p style={{ margin: 0 }}>A Model allowlist with {mono(dialog.models.join(", "))}, in Watch: it records calls to other models and blocks nothing.</p>
        ) : null}
        busy={saving}
        choices={dialog?.kind === "allow" ? [
          { label: allowlistTarget && allowlistMissing.length ? "Allow for all agents" : allowlistTarget ? "Turn on in Watch" : "Add in Watch", tone: "primary" as const, onClick: () => void addSuggestedAllowlist(dialog.models) },
        ] : []}
        onCancel={cancelDialog}
      />
      <ChoiceDialog
        open={dialog?.kind === "kwall"}
        title={dialog?.kind === "kwall" ? `Cover all agents with the ${keywordsShort(dialog.rule.params as KeywordParams)} rule?` : ""}
        body={dialog?.kind === "kwall" ? (
          <>
            <p style={{ margin: "0 0 8px" }}>It will apply to all {agents.length} agents, in <strong>Watch</strong>. Nothing is blocked until you switch it to Enforce.</p>
            <p className="ctl-cap" style={{ margin: 0 }}>{dialog.rule.appliesTo === "all" ? "" : dialog.rule.appliesTo.join(", ")} {dialog.rule.appliesTo !== "all" && dialog.rule.appliesTo.length > 1 ? "keep their" : "keeps its"} own copy, so nothing changes for {dialog.rule.appliesTo !== "all" && dialog.rule.appliesTo.length > 1 ? "them" : "it"}.</p>
          </>
        ) : null}
        busy={saving}
        choices={[{ label: "Cover all agents", tone: "primary", onClick: () => { if (dialog?.kind === "kwall") void coverAll(dialog.rule); } }]}
        onCancel={cancelDialog}
      />
      <ConfirmDialog
        open={dialog?.kind === "stop"}
        title="Let this rule stop agents?"
        body={dialog?.kind === "stop" ? <>{RESPONSE_EFFECT.stop} {appliesNow(dialog.next.appliesTo)}{canAct(dialog.next) && <span style={{ display: "block", marginTop: 8 }}>{UNNAMED_CALLS_REFUSED}</span>}</> : null}
        confirmLabel={RESPONSE_LABEL.stop}
        confirmPhrase={dialog?.kind === "stop" ? stopPhrase(dialog.next.appliesTo) : "stop"}
        busy={saving}
        onConfirm={() => { if (dialog?.kind === "stop" && draft) void commit(dialog.rule, draft); }}
        onCancel={cancelDialog}
      />
      <ConfirmDialog
        open={dialog?.kind === "keyword"}
        title={dialog?.kind === "keyword" ? `Let this rule ${keywordVerb(dialog.next.response)} on incoming data?` : ""}
        body={dialog?.kind === "keyword" ? <>{ruleSentenceText(dialog.next)} The agent can’t go on with that data in its run: it sends the same data again on every call. {appliesNow(dialog.next.appliesTo)}{canAct(dialog.next) && <span style={{ display: "block", marginTop: 8 }}>{UNNAMED_CALLS_REFUSED}</span>}</> : null}
        confirmLabel={dialog?.kind === "keyword" && dialog.next.response === "pause" ? "Pause on incoming data" : "Block on incoming data"}
        confirmPhrase={dialog?.kind === "keyword" ? keywordPhrase(dialog.next.appliesTo, dialog.next.response) : "block"}
        busy={saving}
        onConfirm={() => { if (dialog?.kind === "keyword" && draft) void commit(dialog.rule, draft); }}
        onCancel={cancelDialog}
      />
      <ConfirmDialog
        open={dialog?.kind === "weaken"}
        title={dialog?.kind === "weaken" ? `Make the ${RULE_LABELS[dialog.rule.ruleType]} rule weaker?` : ""}
        body={dialog?.kind === "weaken" ? (
          <>
            <ul style={{ margin: "0 0 8px", paddingLeft: 18 }}>{dialog.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            You can undo it.
          </>
        ) : null}
        confirmLabel="Save the change"
        cancelLabel="Keep it as it is"
        busy={saving}
        onConfirm={() => { setDialog(null); save(true); }}
        onCancel={cancelDialog}
      />

      <ConfirmDialog
        open={dialog?.kind === "remove"}
        title={dialog?.kind === "remove" ? `Remove the ${RULE_LABELS[dialog.rule.ruleType]} rule?` : ""}
        body={dialog?.kind === "remove" ? <>{ruleSentenceText(dialog.rule)} {dialog.rule.mode === "off" ? "It's off now, so nothing changes for your agents." : dialog.rule.mode === "watch" ? "It stops recording right away." : "It stops right away."} Its history is kept.</> : null}
        confirmLabel="Remove rule"
        cancelLabel="Keep rule"
        busy={saving}
        onConfirm={() => { if (dialog?.kind === "remove") void remove(dialog.rule); }}
        onCancel={cancelDialog}
      />
      <ConfirmDialog
        open={dialog?.kind === "discard"}
        tone="neutral"
        title={dialog?.kind === "discard" ? `Discard your changes to ${dialog.label}?` : ""}
        body="The rule stays as it was."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={() => {
          if (dialog?.kind !== "discard") return;
          const then = dialog.then;
          setDialog(null);
          if (selected) setDraft(draftFrom(selected));
          dropKept();
          then();
        }}
        onCancel={cancelDialog}
      />
    </div>
    </OrgBaselineViewCtx.Provider>
  );
}

/** An agent's call count over the window a rule version's would-acts cover: a newer version or window never reads an older count. */
const callsKey = (rule: GovernanceRule, since: string, agent: string) => `${rule.id}@${rule.version}@${since}:${agent}`;

/** The Start and Stop confirms, worded by what the rule does. */
const ACT_WORDS: Record<GovernanceResponse, { title: string; start: string; would: string; effect: string; stopTitle: string; keep: string }> = {
  block: { title: "Start blocking with this rule?", start: "Start blocking", would: "Would have blocked", effect: "a call that matches fails with a plain reason. The agent keeps going.", stopTitle: "Stop blocking with this rule?", keep: "Keep blocking" },
  pause: { title: "Start pausing agents with this rule?", start: "Start pausing", would: "Would have paused", effect: "a call that matches ends the agent’s run, and it waits until someone resumes it.", stopTitle: "Stop pausing agents with this rule?", keep: "Keep pausing" },
  stop: { title: "Start stopping agents with this rule?", start: "Start stopping", would: "Would have stopped", effect: "a call that matches stops the agent until someone resumes it.", stopTitle: "Stop this rule stopping agents?", keep: "Keep stopping" },
  notify: { title: "Turn on alerts for this rule?", start: "Turn on alerts", would: "Would have alerted you", effect: "a call that matches sends you an alert. The call goes through.", stopTitle: "Turn off alerts from this rule?", keep: "Keep alerts" },
};

/** Old tool results holds the notify response but trims, and Repeated blocks alerts about calls that were blocked: their confirms say so. */
const TRIM_WORDS: (typeof ACT_WORDS)[GovernanceResponse] = {
  title: "Start trimming old tool results?", start: "Start trimming", would: "Would have trimmed",
  effect: "a large request goes to the model with its old tool results replaced by a short note. This edits what the agent sends. No call is blocked.",
  stopTitle: "Stop trimming old tool results?", keep: "Keep trimming",
};
/** What Repeated blocks does at its limit. It matches no call of its own, so "a call that matches" isn't its to say. */
const STREAK_THEN: Record<GovernanceResponse, string> = {
  pause: "its run ends, and it waits until someone resumes it.", stop: "it is stopped until someone resumes it.",
  notify: "you get an alert. The agent keeps going.",
  // Never offered or saved (the engine refuses Block for this rule): kept for the full record.
  block: "you get an alert. The agent keeps going.",
};
/** Model routing holds the notify response too, and changes the model a call goes to. */
const ROUTE_WORDS: (typeof ACT_WORDS)[GovernanceResponse] = {
  title: "Start sending calls to cheaper models?", start: "Start routing", would: "Could have used a cheaper model",
  effect: "a call that can use a cheaper model on your list is sent to it. This changes the model the agent asked for. No call is blocked.",
  stopTitle: "Stop sending calls to cheaper models?", keep: "Keep routing",
};
const actWords = (rule: Pick<GovernanceRule, "ruleType" | "response" | "params">) => {
  if (trims(rule)) return TRIM_WORDS;
  if (routes(rule)) return ROUTE_WORDS;
  const words = ACT_WORDS[rule.response ?? "block"];
  if (rule.ruleType !== "block_streak") return words;
  return { ...words, effect: `when an agent has ${(rule.params as BlockStreakParams).threshold.toLocaleString("en-US")} calls in a row blocked in a run, ${STREAK_THEN[rule.response ?? "notify"]}` };
};

/** "Two identical loop breakers": each kind of rule, more than one. */
const RULE_PLURAL: Record<GovernanceRuleType, string> = {
  spend_cap: "spend caps", loop_breaker: "loop breakers", call_rate: "call rate rules", model_allowlist: "model allowlists", tool_list: "tool lists", keyword: "Keywords rules",
  send_limit: "Where tools can send data rules", outside_then_send: "Outside content, then send data rules",
  block_streak: "Repeated blocks rules", trim_results: "Old tool results rules", data_deletion: "Data deletion rules", model_route: "Model routing rules",
  step_order: "Require a step first rules", arg_limit: "Limit a tool’s values rules",
};

/** "6 agents will lose this rule", for moving a rule from all agents to some. */
const loseCount = (agents: string[], kept: string[]) => {
  const n = agents.filter((a) => !kept.includes(a)).length;
  return `${n} ${n === 1 ? "agent" : "agents"} will lose this rule`;
};


/**
 * What Enforce would have done: the last 7 days, and how long it has been
 * recording since its last change. An allowlist that caught every call an
 * agent made says so: that agent would stop working.
 */
function EnforcePreview({ rule, next, wouldAct, week, agentCalls }: {
  rule: GovernanceRule; next: GovernanceRule; wouldAct: RuleWouldActResult | null; week: RuleActionCounts | undefined; agentCalls: Record<string, number>;
}) {
  const watched = rule.mode === "watch";
  // Model routing's calls are counted apart: nothing was caught on them.
  const n = watched && routes(next) ? (week ? week.wouldRoute ?? 0 : null) : watched && week ? week.wouldAct : watched && wouldAct ? Object.values(wouldAct.byAgent).reduce((a, b) => a + b, 0) : null;
  const since = watched && wouldAct?.since ? fmtDay(wouldAct.since) : null;
  const all = wouldAct && !wouldAct.unversioned && next.ruleType === "model_allowlist"
    ? Object.entries(wouldAct.byAgent).filter(([a, c]) => c > 0 && agentCalls[callsKey(rule, wouldAct.since ?? "", a)] !== undefined && c >= agentCalls[callsKey(rule, wouldAct.since ?? "", a)] && (next.appliesTo === "all" || next.appliesTo.includes(a)))
    : [];
  // What the engine counts for this rule: Old tool results counts requests it would have trimmed, Repeated blocks the times its limit was reached, every other rule calls.
  const unit = next.ruleType === "trim_results" ? ["request", "requests"] : next.ruleType === "block_streak" ? ["time", "times"] : ["call", "calls"];
  return (
    <>
      <p style={{ margin: "0 0 4px" }}><strong>{RULE_LABELS[next.ruleType]}</strong> · {ruleConditionText(next)}</p>
      <p className="ctl-cap" style={{ margin: "0 0 14px" }}>Applies to {whoFor(next.appliesTo)}</p>
      <div className="ctl-tiles">
        <div className="ctl-tile"><div className="ctl-tile__lbl">{actWords(next).would}</div><div className="ctl-tile__num">{n === null ? "—" : n ? `${n.toLocaleString("en-US")} ${n === 1 ? unit[0] : unit[1]}` : `no ${unit[1]}`}</div><div className="ctl-cap">{week || !watched ? "last 7 days" : "since its last change"}</div></div>
        <div className="ctl-tile"><div className="ctl-tile__lbl">Watching since</div><div className="ctl-tile__num">{since ?? "—"}</div><div className="ctl-cap">{watched ? "since its last change" : "Turn on Watch first to see what it would do"}</div></div>
      </div>
      {all.map(([a, c]) => (
        <p key={a} className="ctl-warnbox"><strong>This would block every call {a} makes.</strong> None of its {c.toLocaleString("en-US")} {c === 1 ? "call" : "calls"} since the last change used a model on this allowlist. Add its model first if {a} should keep working.</p>
      ))}
      <p style={{ margin: "14px 0 0" }}>From now on, {actWords(next).effect}</p>
      {canAct(next) && <p className="ctl-cap" style={{ margin: "8px 0 0" }}>{UNNAMED_CALLS_REFUSED}</p>}
    </>
  );
}
