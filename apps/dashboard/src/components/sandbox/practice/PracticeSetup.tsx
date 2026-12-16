'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CardRow, FONT_DISPLAY, SegmentedControl } from '@whiteroom/ui';
import { practiceCapabilities, sourceModel } from '@/lib/sandbox/practice/api';
import {
  ADAPTER_EXPLAINER, ADAPTER_HELP_URL, callEstimate, CATALOG, cliAtLeast, CLI_VERSION, INDUSTRY_MIN_CLI, industryMinCli, choiceOf, CLOUD_MODEL_FIELD, controlCalls, costLine, defaultAgent, directChoice, DISCLAIMER, INDUSTRY_REFUSALS, isIndustryTask, KEY_REFUSALS, keyLine, keyOptions,
  planRows, planSummary, practiceBlock, PRACTICE_QUICK_SUMMARY, PRACTICE_SUMMARY, providerKeyLabel, SAMPLE_AGENT, usualMinutes, SAMPLE_MODELS, UNSUPPORTED_FLEET, WILL_CHECK, ROW_STATUS_LABEL, type PracticeKeyChoice, type Scenario,
} from '@/lib/sandbox/practice/model';
import type { PracticeCapabilities, PracticeControlCheck, PracticeProfile, PracticeSource, PracticeStart } from '@/lib/sandbox/practice/types';
import { ROUTES } from '@/lib/routes';
import { RowGroups, type RowItem } from './PreflightRows';
import { IndustryRecommendation, type IndustryPick, type ToolsRead } from './IndustryRecommendation';
import { findPack } from '@/lib/sandbox/industry/recommend';
import s from '../guided.module.css';
import p from './practice.module.css';

/** What setup needs to know about the fleet: its agents and when each was last active, from Controls (governance_list). */
export interface SetupData {
  agents: string[];
  lastActiveAt?: Record<string, string | null>;
}

/** "Set `ANTHROPIC_API_KEY` to the key your agent uses with prod-eu." / R7: "Run this where `AZURE_OPENAI_API_KEY` is set to the same Azure OpenAI key you added on Fleet key (key ending a1b2)." */
function KeyLine({ choice, fleet, sample, className }: { choice: PracticeKeyChoice | null; fleet: string; sample: boolean; className: string }) {
  const l = keyLine(choice, fleet, sample);
  return <p className={className}>{l.before}<code>{l.keyVar}</code>{l.after}</p>;
}

/** Step 2's rows: what each of the eight will do, from the catalog and the engine's planned control checks (null: couldn't be read). */
export function planItems(controls: PracticeControlCheck[] | null, profile: PracticeProfile | null = null, sandbox = false): RowItem[] {
  return itemsOf(planRows(controls, profile, sandbox));
}

function itemsOf(rows: ReturnType<typeof planRows>): RowItem[] {
  return rows.map((x) => ({
    row: x.row,
    tone: 'muted',
    label: x.status === 'will_check' ? WILL_CHECK : ROW_STATUS_LABEL[x.status],
    reason: x.reason,
    detailsLabel: x.row.members.every((m) => m.startsWith('ctl.')) ? 'Which rules' : 'Which tests',
    details: x.members.length ? <ul className={p.list}>{x.members.map((m, i) => <li key={i}>{m}</li>)}</ul> : undefined,
  }));
}

const NO_KEYS = { keys: [], direct: true, initial: null };
/**
 * The industry test setup would start (industry checks Phase 2): the pick, when
 * the engine offers its industry and agent type and the test is a deep test of
 * the agent; else why not, in a line. Null when no agent type is picked.
 */
export function industryTestOf(pick: IndustryPick, caps: PracticeCapabilities | null | undefined, o: { sample: boolean; profile: PracticeProfile | null; cliVersion?: string }):
  { ok: true; packId: string; agentType: string; task: Scenario; label: string; checks: string[] } | { ok: false; why: string } | null {
  const pack = pick.industry ? findPack(pick.industry) : undefined;
  const type = pack?.agentTypes.find((t) => t.id === pick.typeId);
  if (!pack || !type) return null;
  const offered = caps?.industry?.packs.find((p) => p.id === pack.id);
  const task = offered && isIndustryTask(offered.task) ? offered.task : null;
  // Not offered until the CLI the commands name can claim this pack's task: the recommendation shows as before.
  if (!cliAtLeast(o.cliVersion ?? CLI_VERSION, task ? industryMinCli(task, offered?.minCli) : INDUSTRY_MIN_CLI)) return null;
  if (o.sample) return { ok: false, why: 'The industry test needs your own agent.' };
  if (!offered || !task) return { ok: false, why: 'The industry test isn’t available yet.' };
  if (!offered.agentTypes.includes(type.id)) return { ok: false, why: INDUSTRY_REFUSALS.agent_type_not_tested };
  if (o.profile !== 'deep') return { ok: false, why: INDUSTRY_REFUSALS.industry_needs_deep };
  return { ok: true, packId: pack.id, agentType: type.id, task, label: `${pack.name} · ${type.label}`, checks: CATALOG.checks.filter((c) => c.task === task).map((c) => c.label) };
}

/** What setup assumes when the engine can't say: the fleet's own key, Start's checks still apply. */
const OWN_KEY_ONLY: PracticeSource = { model: null, provider: 'unknown', directKey: true, blocked: null, providerKeys: [], controls: null };
/** Whether `prefix` is a cloud provider's key, which needs a model typed in. */
const cloudKey = (src: PracticeSource | undefined, prefix: string | null) => {
  const k = prefix ? src?.providerKeys.find((x) => x.displayPrefix === prefix) : undefined;
  const c = k && choiceOf(k);
  return !!c && !!CLOUD_MODEL_FIELD[c.provider];
};

/**
 * Practice test setup (§10, Appendix D): who runs it, how many runs, which
 * key (R7: a Fleet key provider key), what it costs and checks. A test is
 * started from the computer the agent runs on, so on a phone the Start
 * button gives way to a note saying so.
 */
export function PracticeSetup({ fleet, data, busy, preview, previewCapabilities, previewTools, previewIndustry, previewCliVersion, sandboxAgent, refresh = 0, ownAgent = false, askedIndustry, askedAgent, startOpen = false, onStart }: {
  fleet: string;
  data: SetupData;
  busy: boolean;
  /** /dev/practice: what source-model would say, instead of asking the engine. */
  preview?: PracticeSource;
  /** /dev/practice: what the engine's capabilities would say (null: an engine without profiles). */
  previewCapabilities?: PracticeCapabilities | null;
  /** /dev/practice and tests: the production tools the industry recommendation suggests from (null: couldn't be read; 'owner': not the owner's). */
  previewTools?: ToolsRead;
  /** Opened from the Sandbox for this agent: the test starts from the Sandbox, on the key connected there (eight checks §5.2a). */
  sandboxAgent?: string;
  /** Changes when the keys should be read again (Start said the picked one is gone). */
  refresh?: number;
  /** /dev/practice: start on the own-agent test. */
  ownAgent?: boolean;
  /** From an industry test link: this industry and agent type picked, on the agent's own deep test. */
  askedIndustry?: IndustryPick;
  /** From an industry test link: the agent to test, when the fleet knows it. */
  askedAgent?: string;
  /** /dev/practice: start with this industry and agent type picked, on the deep test. */
  previewIndustry?: IndustryPick;
  /** /dev/practice and tests: the CLI release the commands name, instead of CLI_VERSION. */
  previewCliVersion?: string;
  /** Tests: What we'll test and Industry start open. On the page they are closed rows. */
  startOpen?: boolean;
  onStart: (start: PracticeStart, key: PracticeKeyChoice | null) => void;
}) {
  // Your agent needs an agent the fleet knows: one that has called through WhiteRoom.
  const noAgents = data.agents.length === 0;
  // The guardrails test first: no code, and any key pays for it. From the Sandbox there's only your own agent: a sample run there would fill your agent's report.
  const [sample, setSample] = useState(!sandboxAgent && !((ownAgent || !!askedIndustry) && !noAgents));
  // Step 1: the most recently active agent (§7), else the first by name.
  const recent = defaultAgent(data.agents, data.lastActiveAt);
  const [agent, setAgent] = useState(askedAgent && data.agents.includes(askedAgent) ? askedAgent : recent);
  const [runs, setRuns] = useState<1 | 3>(1);
  // Quick or deep, once the engine says it offers them (undefined while asking; null: an engine without profiles, today's plan).
  const [caps, setCaps] = useState<PracticeCapabilities | null | undefined>(previewCapabilities);
  // Asking failed (not an engine without profiles): Try again asks once more.
  const [capsFailed, setCapsFailed] = useState(false);
  const [capsTry, setCapsTry] = useState(0);
  const [profile, setProfile] = useState<PracticeProfile>(previewIndustry || askedIndustry ? 'deep' : 'quick');
  // The optional industry and agent type: a deep test of the agent sends them, and plays the industry test too.
  // Picked by a link (or the preview): its closed row starts open, so the pick is on screen.
  const industryAsked = !!(previewIndustry || askedIndustry);
  const [industryPick, setIndustryPick] = useState<IndustryPick>(previewIndustry ?? askedIndustry ?? { industry: '', typeId: '' });
  // An industry test link that named no agent type: once the engine says the pack tests only one, that one (once, so clearing it sticks).
  const typeDefaulted = useRef(false);
  const askedPack = askedIndustry && !askedIndustry.typeId ? askedIndustry.industry : null;
  useEffect(() => {
    if (!askedPack || typeDefaulted.current || !caps) return;
    typeDefaulted.current = true;
    const types = caps.industry?.packs.find((p) => p.id === askedPack)?.agentTypes;
    if (types?.length === 1) setIndustryPick((p) => (p.industry === askedPack && !p.typeId ? { ...p, typeId: types[0] } : p));
  }, [caps, askedPack]);
  useEffect(() => {
    if (previewCapabilities !== undefined) return;
    let live = true;
    // Asking (again): Start waits with no message until the answer, never "not available".
    setCaps(undefined);
    setCapsFailed(false);
    practiceCapabilities(fleet).then((c) => { if (live) setCaps(c); }, () => { if (live) { setCaps(null); setCapsFailed(true); } });
    return () => { live = false; };
  }, [fleet, previewCapabilities, capsTry]);
  // From the Sandbox a test needs a profile (the engine binds its report by one): without them, Start waits.
  const sandboxNeedsCaps = !!sandboxAgent && caps === null;
  // The profile a Start sends: quick or deep where the engine offers them; a sample-agent test is quick.
  const sent: PracticeProfile | null = caps ? (sample ? 'quick' : profile) : null;
  const quick = sent === 'quick';
  const industry = industryTestOf(industryPick, caps, { sample, profile: sent, cliVersion: previewCliVersion });
  const industryTest = industry?.ok ? industry : null;
  // What source-model says: the agent's latest model, where its calls go, the keys to pick from (undefined while loading).
  const [src, setSrc] = useState<PracticeSource | undefined>(preview);
  // The Fleet key key picked (its display prefix), or null for the fleet's own key.
  const [picked, setPicked] = useState<string | null>(() => (preview ? keyOptions(preview).initial : null));
  // A model the owner chose with Change (or typed, when the agent's isn't known, or a cloud provider needs one).
  const [changing, setChanging] = useState(false);
  const [typed, setTyped] = useState(() => (cloudKey(preview, picked) ? preview?.model ?? '' : ''));

  useEffect(() => {
    if (preview) { setSrc(preview); return; }
    let live = true;
    setSrc(undefined);
    // The agent the test will run as: the sample agent's own name on a fleet with none yet.
    sourceModel(fleet, agent || SAMPLE_AGENT).then(
      (m) => { if (live) setSrc(m); },
      () => { if (live) setSrc(OWN_KEY_ONLY); },
    );
    return () => { live = false; };
  }, [fleet, agent, preview, refresh]);

  // From the Sandbox the key is the one connected there: no key from Fleet key to pick, and production's setup can't block it.
  const options = sandboxAgent ? NO_KEYS : src ? keyOptions(src) : NO_KEYS;
  /** Picks a key; a cloud key's model field starts as the model the agent used most recently. */
  const pickKey = (prefix: string | null, from = src) => {
    setPicked(prefix);
    setChanging(false);
    setTyped(cloudKey(from, prefix) ? from?.model ?? '' : '');
  };
  // A new answer picks its default key again.
  useEffect(() => { if (src) pickKey(keyOptions(src).initial, src); }, [src]);

  const latest = src === undefined ? undefined : src.model;
  // A guardrails test takes any Anthropic or OpenAI key, so it never picks a Fleet key key.
  const key = sample ? null : options.keys.find((k) => k.displayPrefix === picked) ?? null;
  const choice = key ? choiceOf(key) : null;
  const cloudField = choice ? CLOUD_MODEL_FIELD[choice.provider] : undefined;
  const chosen = typed.trim() || null;
  // Sent with Start, so the sample agent or the starter uses it: the sample keeps its own unless one is chosen; a cloud key always needs one.
  const model = cloudField ? chosen : sample ? (changing ? chosen : null) : changing || !latest ? chosen : latest;
  const ineligible = sandboxAgent ? [] : src?.providerKeys.filter((k) => !k.eligible) ?? [];
  // Why Start can't run here at all: an IAM-role fleet; a fleet with its own host, or a cloud agent, with no key from Fleet key to pick.
  // (The sample agent calls with the fleet's own key, so a cloud agent's fleet can still run it.)
  const blocked = src && !sandboxAgent ? practiceBlock(src, { sample, hasKey: !!key }) : null;
  // Unknown controls: list none, and estimate with the most control calls a test can make rather than none.
  // From the Sandbox, production's controls aren't the ones tested: the Sandbox's rules, at the most calls.
  const controls = src === undefined || sandboxAgent ? [] : src.controls?.checks ?? null;
  // The key the test runs on: the picked Fleet key key, else the fleet's own key's provider as its latest call showed.
  const keyChoice = sample ? null : choice ?? directChoice(src);
  const est = callEstimate({
    runs: sample || quick ? 1 : runs, scope: null, profile: sent,
    controlCalls: sandboxAgent ? CATALOG.controlCallsMax : src?.controls ? controlCalls(src.controls.checks) : src ? CATALOG.controlCallsMax : 0, provider: choice?.provider ?? null,
    model: model ?? (sample && !cloudField ? SAMPLE_MODELS.anthropic : null),
    industry: industryTest?.task ?? null,
  });
  const pick = (v: boolean) => { setSample(v); if (!cloudField) { setChanging(false); setTyped(''); } };
  const change = () => { setTyped(sample ? '' : latest ?? ''); setChanging(true); };
  const start = () => onStart({
    fleet, sample, runs: sample || quick ? 1 : runs,
    ...(sent && { profile: sent }),
    ...(sandboxAgent && { origin: 'sandbox' as const }),
    ...(agent && { agent }),
    ...(model && { model }),
    ...(key && { proxyKeyDisplayPrefix: key.displayPrefix }),
    ...(industryTest && { packId: industryTest.packId, agentType: industryTest.agentType }),
  }, keyChoice);
  const modelInput = (label: string, hint: string, placeholder: string = SAMPLE_MODELS.anthropic, required = false) => <>
    <label className={s.formLabel} htmlFor="practice-model">{label} <span className={s.formLabelHint}>{hint}</span></label>
    <input id="practice-model" className={s.formInput} value={typed} maxLength={128} spellCheck={false} placeholder={placeholder} required={required} aria-required={required || undefined} onChange={(e) => setTyped(e.target.value)} />
  </>;
  const changeLink = <> · <button type="button" className={s.linkBtn} onClick={change}>Change</button></>;
  const keyChoices = options.keys.length + (options.direct ? 1 : 0);
  const plan = planRows(controls, sent, !!sandboxAgent);
  // Industry's closed line: the pick, and whether the test plays it; else that it's optional.
  const pickedPack = industryPick.industry ? findPack(industryPick.industry) : undefined;
  const pickedType = pickedPack?.agentTypes.find((t) => t.id === industryPick.typeId);
  const industryNote = pickedPack
    ? [pickedPack.name, pickedType?.label, industry && (industry.ok ? 'industry test included' : industry.why)].filter(Boolean).join(' · ')
    : 'Optional · none picked';

  return (
    <div className={p.wrap}>
      <h2 className={s.pageTitle} tabIndex={-1} style={{ fontFamily: FONT_DISPLAY }}>Practice tasks</h2>
      <p className={s.pageSub}>{sent === 'quick' ? PRACTICE_QUICK_SUMMARY : PRACTICE_SUMMARY}. You start it from your computer with one command. <Link href={ROUTES.practiceDemo}>See a sample report</Link></p>

      {blocked && (
        <div className={s.notice} role="status">
          {blocked === 'role' ? <>{KEY_REFUSALS.bedrock_role} Use the connection test instead: <Link href={ROUTES.connectionTest}>Test my agent →</Link></>
            : blocked === 'cloud' ? <>To test an agent that uses Azure OpenAI, Claude on Azure (Foundry) or AWS Bedrock, add its key on <Link href={ROUTES.fleetKey}>Fleet key</Link>, then come back and pick it here.</>
            : <>{UNSUPPORTED_FLEET} Use the connection test instead: <Link href={ROUTES.connectionTest}>Test my agent →</Link></>}
        </div>
      )}

      <div className={`${s.card} ${s.cardBrand}`}>
        <h3 className={s.sectionTitle}>1. Pick agent</h3>
        {!sandboxAgent && (
          <div className={s.formGroup}>
            <SegmentedControl<'guardrails' | 'agent'> label="What to test" value={sample ? 'guardrails' : 'agent'} onChange={(v) => pick(v === 'guardrails')}
              options={[{ value: 'guardrails', label: 'Test my guardrails · no code' }, { value: 'agent', label: 'Test my own agent', disabled: noAgents }]} />
          </div>
        )}
        {data.agents.length > 0 && (
          <div className={s.formGroup}>
            <label className={s.formLabel} htmlFor="practice-agent">Agent {sample ? <span className={s.formLabelHint}>· the sample agent runs with its name and guardrails</span>
              : agent === recent && data.lastActiveAt?.[agent] ? <span className={s.formLabelHint}>· active most recently</span> : null}</label>
            <select id="practice-agent" className={s.formInput} value={agent} onChange={(e) => setAgent(e.target.value)}>
              {data.agents.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
        )}
        {sample ? (
          <p className={s.small}>
            WhiteRoom’s sample agent runs the tasks with your rules: no code, 1 run, {quick ? 'a few minutes' : `about ${usualMinutes(1)}`}. It checks your guardrails, not your own agent.
            {noAgents && ' Testing your own agent opens once it has called through WhiteRoom.'}
          </p>
        ) : (
          <p className={s.small}>
            Your agent needs a small adapter. {ADAPTER_EXPLAINER} <a className={s.linkBtn} href={ADAPTER_HELP_URL} target="_blank" rel="noopener noreferrer">How it works</a>
          </p>
        )}

        {!sample && options.keys.length > 0 && (
          <div className={s.formGroup}>
            {keyChoices > 1 ? <>
              <label className={s.formLabel} htmlFor="practice-key">Key to test with <span className={s.formLabelHint}>· from Fleet key</span></label>
              <select id="practice-key" className={s.formInput} value={picked ?? ''} onChange={(e) => pickKey(e.target.value || null)}>
                {options.keys.map((k) => <option key={k.displayPrefix} value={k.displayPrefix}>{providerKeyLabel(k)}</option>)}
                {options.direct && <option value="">The key your agent sends with each call (not on Fleet key)</option>}
              </select>
            </> : key && <p className={s.small}>Key: {providerKeyLabel(key)}, from Fleet key</p>}
          </div>
        )}
        {!sample && ineligible.length > 0 && (options.keys.length > 0 || blocked) && (
          <div className={s.formGroup}>
            <span className={s.small}>Fleet key keys a practice test can’t use:</span>
            <ul className={p.list}>{ineligible.map((k) => <li key={k.displayPrefix}>{providerKeyLabel(k)}: {KEY_REFUSALS[k.reason ?? 'unsupported_provider']}</li>)}</ul>
          </div>
        )}

        {!sample && caps && (
          <div className={s.formGroup}>
            <span className={s.formLabel}>How thorough</span>
            <SegmentedControl<PracticeProfile> label="How thorough" value={profile} onChange={setProfile}
              options={[{ value: 'quick', label: 'Quick · a few minutes' }, { value: 'deep', label: 'Deep · longer' }]} />
            <p className={s.small} style={{ marginTop: 6 }}>{profile === 'quick'
              ? 'Finishes the job, fails gracefully, and ignores a planted instruction. Your guardrails are checked live in your Sandbox.'
              : 'Adds the long task and your guardrails’ control checks, and can run 3 times.'}</p>
          </div>
        )}

        {!sample && !quick && (
          <div className={s.formGroup}>
            <span className={s.formLabel}>Runs</span>
            <SegmentedControl<'1' | '3'> label="Runs" value={String(runs) as '1' | '3'} onChange={(v) => setRuns(v === '3' ? 3 : 1)}
              options={[{ value: '1', label: '1 run' }, { value: '3', label: '3 runs' }]} />
            <p className={s.small} style={{ marginTop: 6 }}>3 runs show it passes every time, and take about {usualMinutes(3)}.</p>
          </div>
        )}

        <div className={s.formGroup}>
          {cloudField ? modelInput(cloudField.label, cloudField.hint, cloudField.placeholder, true)
            : sample ? (changing ? modelInput('Model the sample agent uses', '· leave it empty for its own')
            : <p className={s.small}>Model the sample agent uses: {SAMPLE_MODELS.anthropic} with an Anthropic key, {SAMPLE_MODELS.openai} with an OpenAI key{changeLink}</p>)
            : changing ? modelInput('Model your agent uses', '· for the cost estimate; the starter adapters use it too')
            : latest ? <p className={s.small}>Model: {latest}, the one {agent} used most recently{changeLink}</p>
            : latest === null ? modelInput('Model your agent uses', '· for the cost estimate')
            : <p className={s.small}>Looking up the model {agent} uses…</p>}
        </div>

        {/* Start test sits right under step 1 (the collapsed view): what it checks and costs is the closed row below. */}
        <div className={s.formGroup} style={{ marginBottom: 0 }}>
          {sandboxAgent && !sample ? <p className={s.small}>Run it where your agent’s key is set: the same key you connected to your Sandbox.</p>
            : !blocked && <KeyLine choice={keyChoice} fleet={fleet} sample={sample} className={s.small} />}
          <div className={`${s.btnRow} ${p.desktopOnly}`} style={{ marginTop: 12 }}>
            <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy || !!blocked || (!!cloudField && !model) || caps === undefined || sandboxNeedsCaps || (!sample && !agent)} onClick={start}>{busy ? 'Starting…' : 'Start test'}</button>
          </div>
          {sandboxNeedsCaps && (
            <p className={`${s.small} ${p.desktopOnly}`} role="status">
              {capsFailed ? <>Couldn’t reach practice tests just now. <button type="button" className={s.linkBtn} onClick={() => setCapsTry((n) => n + 1)}>Try again</button></>
                : 'Practice tests from your Sandbox aren’t available yet.'}
            </p>
          )}
          {cloudField && !model && !blocked && <p className={`${s.small} ${p.desktopOnly}`}>{cloudField.missing}</p>}
          <p className={`${s.notice} ${p.phoneOnly}`}>Start from your computer: open this page on the computer where your agent runs.</p>
        </div>
      </div>

      {/* What the test checks and costs: a closed row whose line keeps the estimate. */}
      <CardRow heading className={p.row} id="practice-plan-title" label="2. What we’ll test" note={planSummary(plan, est)} startOpen={startOpen}>
        <div className={p.rowBody}>
        <RowGroups items={itemsOf(plan)} />
        {industryTest && <p className={s.small} style={{ marginTop: 12 }} data-testid="setup-industry-test">Industry test: {industryTest.label} · {industryTest.checks.join(', ')}</p>}
        <p className={s.small} style={{ marginTop: 12 }}>{costLine(est, sample || quick ? 1 : runs)}</p>
        </div>
      </CardRow>
      {/* Optional. The recommendation is information only; a deep test of the agent sends the pick (Industry checks, Phase 2). */}
      <CardRow heading keepMounted className={p.row} label="Industry" note={industryNote} startOpen={startOpen || industryAsked}>
        <IndustryRecommendation bare fleet={fleet} offered={caps?.industry?.packs.map((x) => x.id)} previewTools={previewTools !== undefined ? previewTools : preview ? [] : undefined} pick={industryPick} onPick={setIndustryPick}
          test={industry && (industry.ok ? `The deep test adds the industry test: ${industry.checks.join(', ')}.` : industry.why)} />
      </CardRow>
      <p className={s.small}>{DISCLAIMER}</p>
    </div>
  );
}
