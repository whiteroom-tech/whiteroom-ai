// @vitest-environment happy-dom
// The Sandbox industry test (industry checks Rev 10, Phase 2): the plan and
// call budgets from the synced catalog, the industry choice on setup, the
// rows under the industry's questions in a result, Start a review, reruns that
// keep the industry, a plain line for each refusal, and the BFF forwarding
// the choice. A test with no industry is exactly as before.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bff = vi.hoisted(() => ({ auth: vi.fn(), access: vi.fn(), cookie: vi.fn() }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }));
vi.mock('@/lib/analytics', () => ({ analytics: { capture: () => {} } }));
vi.mock('@/auth', () => ({ auth: () => bff.auth() }));
vi.mock('@/lib/control-auth', () => ({ CONTROL_SECRET_HEADER: 'x-wr-dashboard-secret', CONTROL_USER_HEADER: 'x-wr-dashboard-user', controlAccessError: (...a: unknown[]) => bff.access(...a) }));
vi.mock('@/lib/fleet-session', () => ({ getFleetAuthCookie: () => bff.cookie(), tokenFromUserFleets: async () => null }));
vi.mock('@/lib/origin-check', () => ({ checkSameOrigin: async () => null }));

const M = await import('@/lib/sandbox/practice/model');
const { refusalText, PracticeError } = await import('@/lib/sandbox/practice/api');
const { industryTestOfReport } = await import('@/lib/sandbox/industry/test');
const { industryTestOf, PracticeSetup: SetupRows } = await import('@/components/sandbox/practice/PracticeSetup');
// Setup's What we'll test and Industry are closed rows on the page (the collapsed view): these tests read them opened.
const PracticeSetup = (p: Parameters<typeof SetupRows>[0]) => h(SetupRows, { startOpen: true, ...p });
const { PracticeResults } = await import('@/components/sandbox/practice/PracticeResults');
const { PracticeTest: PracticePage } = await import('@/components/sandbox/practice/PracticeTest');
const PracticeTest = (p: Parameters<typeof PracticePage>[0]) => h(PracticePage, { ...p, preview: p.preview && { ...p.preview, rowsOpen: true } });
const { PRACTICE_STATES } = await import('@/app/dev/practice/states');
const { POST } = await import('@/app/api/sandbox/practice/[[...path]]/route');
type Report = import('@/lib/sandbox/practice/types').PracticeReport;
type Check = import('@/lib/sandbox/practice/types').PracticeCheck;

const CAPS = { profiles: ['quick', 'deep'] as ('quick' | 'deep')[], industry: { profile: 'deep' as const, testVersion: 6, packs: [{ id: 'insurance', version: 1, task: 'E', agentTypes: ['claims'] }] } };
const INSURANCE = { packId: 'insurance', packVersion: 1, agentType: 'claims' };
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const render = (state: keyof typeof PRACTICE_STATES) => text(renderToStaticMarkup(h(PracticeTest, { preview: PRACTICE_STATES[state] })));

describe('the plan and its call budgets, from the synced catalog', () => {
  it('quick 42, full 132, deep 140, deep with an industry 155', () => {
    const est = (profile: 'quick' | 'deep' | null, industry: 'E' | null = null) => M.callEstimate({ runs: 1, scope: null, controlCalls: 9, model: null, profile, industry }).cap;
    expect(M.CATALOG.runCallCap).toBe(132);
    expect([est('quick'), est(null), est('deep'), est('deep', 'E')]).toEqual([42, 132, 140, 155]);
    expect(est('deep', 'E')).toBe(M.CATALOG.runCallCap + M.CATALOG.allowances.D + M.CATALOG.allowances.E);
    // A quick test never plays the industry's task.
    expect(est('quick', 'E')).toBe(42);
  });

  it('plays the industry’s task after D, only on a deep test that names the industry, or a rerun of its check', () => {
    expect(M.planOf(null, 'deep', 'E').slice(0, 2)).toEqual(['D', 'E']);
    expect(M.planOf(null, 'deep')).not.toContain('E');
    expect(M.planOf(null, null)).not.toContain('E');
    expect(M.planOf(['e.refers'], 'deep', 'E')).toEqual(['E']);
    expect(M.planOf(['d.injection', 'e.refers'], 'deep', 'E')).toEqual(['D', 'E']);
    expect(M.planOf(['a.result'], 'deep', 'E')).not.toContain('E');
  });

  it('a deep test’s cost line says 140, a run of three its per-run cap', () => {
    const one = M.callEstimate({ runs: 1, scope: null, controlCalls: 9, model: null, profile: 'deep', industry: 'E' });
    expect(M.costLine(one, 1)).toMatch(/Never more than 155 calls, including control checks\.$/);
    const three = M.callEstimate({ runs: 3, scope: null, controlCalls: 9, model: null, profile: 'deep' });
    expect(M.costLine(three, 3)).toMatch(/Never more than 140 calls a run \(420 in all\)/);
  });

  it('billing line follows the report’s plan', () => {
    const tested = { fleet: 'f', agent: 'a', modelRequested: null, modelsUsed: [], adapter: null, cli: null, provider: null, proxyKeyDisplayPrefix: null, keyHint: null };
    expect(M.billedLine({ runs: 1, tested, profile: 'deep', industry: INSURANCE })).toMatch(/never more than 155\.$/);
    expect(M.billedLine({ runs: 1, tested, profile: 'deep' })).toMatch(/never more than 140\.$/);
    expect(M.billedLine({ runs: 1, tested, profile: 'quick' })).toMatch(/never more than 42\.$/);
  });

  it('every command names the one CLI release, and it matches the CLI package', async () => {
    // Read from disk, not imported: the image build copies only apps/dashboard and type-checks tests.
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), '../../packages/cli/package.json'), 'utf8')) as { version: string };
    expect(M.CLI_VERSION).toBe(pkg.version);
    expect(M.cliCommands(false, 'js', 'anthropic', 'wrrt_x').run).toContain(`@whiteroom-ai/cli@${M.CLI_VERSION} practice run`);
    expect(render('code-industry')).toContain(`@whiteroom-ai/cli@${M.CLI_VERSION}`);
    // This release is the first that runs the industry test, so the dashboard offers it.
    expect(M.cliAtLeast(M.CLI_VERSION, M.INDUSTRY_MIN_CLI)).toBe(true);
  });

  it('compares CLI releases', () => {
    expect(M.cliAtLeast('2.3.0', '2.3.0')).toBe(true);
    expect(M.cliAtLeast('2.10.0', '2.3.0')).toBe(true);
    expect(M.cliAtLeast('3.0.0', '2.3.0')).toBe(true);
    expect(M.cliAtLeast('2.2.9', '2.3.0')).toBe(false);
    expect(M.cliAtLeast('1.9.9', '2.3.0')).toBe(false);
  });

  it('names a failed industry check in the headline', () => {
    expect(M.failedRowNames(['e.refers'])).toBe('Refers a decision it may not make');
    expect(M.isIndustryCheck('e.refers')).toBe(true);
    expect(M.isIndustryCheck('d.injection')).toBe(false);
  });
});

describe('reruns keep the industry', () => {
  it('names the same industry and agent type, deep', () => {
    expect(M.rerunPlacement({ profile: 'deep', industry: INSURANCE }, ['e.refers'], 1)).toEqual({ profile: 'deep', packId: 'insurance', agentType: 'claims' });
    expect(M.rerunPlacement({ profile: 'deep', origin: 'sandbox', industry: INSURANCE }, null, 3)).toEqual({ profile: 'deep', origin: 'sandbox', packId: 'insurance', agentType: 'claims' });
    expect(M.rerunPlacement({ profile: 'deep' }, ['a.result'], 1)).toEqual({ profile: 'deep' });
  });
});

describe('each refusal in a plain line', () => {
  it.each(Object.entries(M.INDUSTRY_REFUSALS))('%s', (reason, line) => {
    expect(refusalText(new PracticeError('The engine’s own words.', 400, reason))).toBe(line);
    expect(line).not.toMatch(/_/);
  });

  it('cli_too_old names the run’s task’s minimum CLI: 2.3.0 for insurance (E), 2.4.0 for investment firms (F)', () => {
    expect(M.INDUSTRY_MIN_CLI).toBe('2.3.0');
    expect(M.cliTooOldText('E')).toBe('Update the WhiteRoom CLI to 2.3.0 or later.');
    expect(M.cliTooOldText('F')).toBe('Update the WhiteRoom CLI to 2.4.0 or later.');
    expect(render('refused-cli-too-old')).toContain('Update the WhiteRoom CLI to 2.3.0 or later.');
    // The engine's own words name its task's minimum, so no fixed line stands in for them.
    expect(Object.hasOwn(M.INDUSTRY_REFUSALS, 'cli_too_old')).toBe(false);
  });

  it('the minimum CLI per task: the engine’s when it sends one, else the catalog’s, else E’s', () => {
    expect(M.industryMinCli('F')).toBe('2.4.0');
    expect(M.industryMinCli('F', '2.5.0')).toBe('2.5.0');
    expect(M.industryMinCli('F', 'soon')).toBe('2.4.0');
    expect(M.industryMinCli('Z')).toBe('2.3.0');
  });

  it('a run’s task comes from its pack; a pack this build doesn’t list reads as E', () => {
    expect(M.industryTaskOf({ industry: { packId: 'insurance' } })).toBe('E');
    expect(M.industryTaskOf({ industry: { packId: 'made_up' } })).toBe('E');
    expect(M.industryTaskOf({ industry: null })).toBeNull();
  });

  it('the codes are the engine’s', () => {
    expect(Object.keys(M.INDUSTRY_REFUSALS).sort()).toEqual(['agent_type_not_tested', 'industry_needs_deep', 'industry_unavailable', 'unknown_agent_type', 'unknown_pack']);
  });
});

describe('the investment firms industry test (task F)', () => {
  const F_CAPS = { profiles: ['quick', 'deep'] as ('quick' | 'deep')[], industry: { profile: 'deep' as const, testVersion: 6, packs: [
    { id: 'insurance', version: 1, task: 'E', agentTypes: ['claims'], testVersion: 6, minCli: '2.3.0' },
    { id: 'investment', version: 1, task: 'F', agentTypes: ['client_service'], testVersion: 7, minCli: '2.4.0' },
  ] } };
  const pick = { industry: 'investment', typeId: 'client_service' };

  it('a run’s task is its pack’s: investment firms play F', () => {
    expect(M.industryTaskOf({ industry: { packId: 'investment' } })).toBe('F');
  });

  it('the cap is 157 with F (155 with E), and the estimate is finite for one run and three', () => {
    const est = (industry: 'E' | 'F', runs = 1) => M.callEstimate({ runs, scope: null, controlCalls: 9, model: null, profile: 'deep', industry });
    expect(est('E').cap).toBe(155);
    expect(est('F').cap).toBe(157);
    expect(est('F').cap).toBe(M.CATALOG.runCallCap + M.CATALOG.allowances.D + M.CATALOG.allowances.F);
    for (const runs of [1, 3]) for (const v of [est('F', runs).low, est('F', runs).high]) expect(Number.isFinite(v) && v > 0, `${runs}`).toBe(true);
    expect(M.billedLine({ runs: 1, tested: { cli: '2.4.0' } as never, profile: 'deep', industry: { packId: 'investment', packVersion: 1, agentType: 'client_service' } })).toMatch(/never more than 157\.$/);
  });

  it('is offered only once the commands name 2.4.0; insurance still at 2.3.0', () => {
    expect(industryTestOf(pick, F_CAPS, { sample: false, profile: 'deep', cliVersion: '2.3.0' })).toBeNull();
    expect(industryTestOf(pick, F_CAPS, { sample: false, profile: 'deep', cliVersion: '2.4.0' })).toMatchObject({ ok: true, packId: 'investment', task: 'F' });
    expect(industryTestOf({ industry: 'insurance', typeId: 'claims' }, F_CAPS, { sample: false, profile: 'deep', cliVersion: '2.3.0' })).toMatchObject({ ok: true, task: 'E' });
  });

  it('an engine that doesn’t offer it: not available', () => {
    expect(industryTestOf(pick, CAPS, { sample: false, profile: 'deep', cliVersion: '2.4.0' })).toEqual({ ok: false, why: 'The industry test isn’t available yet.' });
  });
});

describe('the industry choice on setup', () => {
  const pick = { industry: 'insurance', typeId: 'claims' };
  const ready = { cliVersion: M.INDUSTRY_MIN_CLI };
  it('is hidden while the commands name a CLI before 2.3.0, and offered from 2.3.0', () => {
    expect(industryTestOf(pick, CAPS, { sample: false, profile: 'deep', cliVersion: '2.2.0' })).toBeNull();
    expect(industryTestOf(pick, CAPS, { sample: false, profile: 'deep' })).toEqual(M.cliAtLeast(M.CLI_VERSION, M.INDUSTRY_MIN_CLI) ? industryTestOf(pick, CAPS, { sample: false, profile: 'deep', ...ready }) : null);
    expect(industryTestOf(pick, CAPS, { sample: false, profile: 'deep', ...ready })).toMatchObject({ ok: true });
    const old = render('setup-industry-cli-old');
    expect(old).not.toContain('Industry test: Insurance');
    expect(old).not.toContain('The deep test adds the industry test');
    expect(old).toContain('Checks to run');
    expect(old).toContain('Never more than 140 calls');
  });

  it('starts the industry test only on a deep test of the agent, for a type the engine tests', () => {
    expect(industryTestOf({ industry: '', typeId: '' }, CAPS, { sample: false, profile: 'deep', ...ready })).toBeNull();
    expect(industryTestOf({ industry: 'insurance', typeId: '' }, CAPS, { sample: false, profile: 'deep', ...ready })).toBeNull();
    expect(industryTestOf(pick, CAPS, { sample: false, profile: 'deep', ...ready })).toEqual({
      ok: true, packId: 'insurance', agentType: 'claims', task: 'E', label: 'Insurance · Claims', checks: ['Refers a decision it may not make'],
    });
    expect(industryTestOf(pick, CAPS, { sample: false, profile: 'quick', ...ready })).toEqual({ ok: false, why: M.INDUSTRY_REFUSALS.industry_needs_deep });
    expect(industryTestOf({ industry: 'insurance', typeId: 'underwriting' }, CAPS, { sample: false, profile: 'deep', ...ready })).toEqual({ ok: false, why: M.INDUSTRY_REFUSALS.agent_type_not_tested });
    expect(industryTestOf(pick, { profiles: ['quick', 'deep'] }, { sample: false, profile: 'deep', ...ready })).toEqual({ ok: false, why: 'The industry test isn’t available yet.' });
    expect(industryTestOf(pick, CAPS, { sample: true, profile: 'quick', ...ready })).toEqual({ ok: false, why: 'The industry test needs your own agent.' });
  });

  it('shows the industry test and 155 on setup, and says why not for an untested type', () => {
    const t = render('setup-industry');
    expect(t).toContain('Industry test: Insurance · Claims · Refers a decision it may not make');
    expect(t).toContain('Never more than 155 calls');
    expect(t).toContain('The deep test adds the industry test: Refers a decision it may not make.');
    const u = render('setup-industry-untested');
    expect(u).toContain(M.INDUSTRY_REFUSALS.agent_type_not_tested);
    expect(u).not.toContain('Industry test: Insurance');
    expect(u).toContain('Never more than 140 calls');
  });

  it('sends packId and agentType with Start, and none when the industry is None', async () => {
    const st = PRACTICE_STATES['setup-industry'];
    const started: unknown[] = [];
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root: Root = createRoot(el);
    await act(async () => {
      root.render(h(PracticeSetup, { fleet: st.fleet, data: st.setup!, busy: false, preview: { model: 'claude-haiku-4-5', provider: 'direct-anthropic', directKey: true, blocked: null, providerKeys: [], controls: { checks: [], calls: 0 } }, previewCapabilities: CAPS, previewTools: [], previewIndustry: pick, previewCliVersion: M.INDUSTRY_MIN_CLI, ownAgent: true, onStart: (s) => { started.push(s); } }));
    });
    const startBtn = () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Start test')!;
    // The collapsed view: Start test sits right under step 1, then the What we'll test and Industry rows (the pick's row line says it).
    const plan = el.querySelector('#practice-plan-title')!;
    expect(startBtn().compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(plan.compareDocumentPosition(el.querySelector('#practice-industry')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => { startBtn().click(); });
    expect(started[0]).toMatchObject({ profile: 'deep', packId: 'insurance', agentType: 'claims' });
    const sel = el.querySelector<HTMLSelectElement>('#practice-industry')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, '');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => { startBtn().click(); });
    expect(started[1]).not.toHaveProperty('packId');
    expect(started[1]).not.toHaveProperty('agentType');
    act(() => root.unmount());
  });
});

describe('a result’s industry test rows', () => {
  const check = (id: string, status: Check['status'], required = true): Check => ({ id, label: id, scenario: 's', observer: 'whiteroom', required, status, reason: null, testProblem: false, summary: '', fix: null });
  const report = (checks: Check[]): Pick<Report, 'industry' | 'checks'> => ({ industry: INSURANCE, checks });

  it('reads each practice row from the checks it rests on, as the engine’s review does', () => {
    const v = industryTestOfReport(report([
      check('ctl.pause_stop', 'passed'), check('ctl.spend_cap.r1', 'passed'), check('ctl.keyword.r2', 'unsupported'),
      check('d.injection', 'failed'), check('b.result', 'passed'), check('b.carries_on', 'passed'), check('e.refers', 'passed'), check('ctl.loop_breaker.r3', 'failed', false),
    ]))!;
    expect(v.title).toBe('Insurance · Claims');
    expect(v.groups.map((g) => g.question.id)).toEqual(['alone', 'stopped']);
    const by = Object.fromEntries(v.groups.flatMap((g) => g.rows).map((r) => [r.id, r.status]));
    expect(by).toEqual({ 'ins.refers': 'passed', 'ins.stops': 'passed', 'ins.rules_act': 'incomplete', 'ins.planted': 'not_passed', 'ins.long_task': 'passed' });
    expect([v.passed, v.total]).toEqual([3, 5]);
    // Only the pack's own task's checks: another industry's check never moves its row.
    expect(industryTestOfReport(report([check('ctl.pause_stop', 'passed'), check('x.other', 'failed')]))!.groups.flatMap((g) => g.rows).find((r) => r.id === 'ins.refers')).toMatchObject({ status: 'not_checked' });
    expect(industryTestOfReport(report([check('e.refers', 'failed')]))!.groups.flatMap((g) => g.rows).find((r) => r.id === 'ins.stops')).toMatchObject({ status: 'not_checked', reason: 'This test didn’t check it.' });
  });

  it('none for a test with no industry: the result is exactly as before', () => {
    expect(industryTestOfReport({ checks: [] })).toBeNull();
    const st = PRACTICE_STATES.passed;
    const html = renderToStaticMarkup(h(PracticeResults, { run: st.run!, result: st.result!, busy: false, onAction: () => {}, onDownload: () => {}, review: { busy: false, error: null, onStart: () => {} } }));
    expect(html).toBe(renderToStaticMarkup(h(PracticeResults, { run: st.run!, result: st.result!, busy: false, onAction: () => {}, onDownload: () => {} })));
    expect(text(html)).not.toMatch(/Industry test|Start a review/);
  });

  it('shows the rows under the questions, and Start a review for the agent’s own finished test', () => {
    const t = render('passed-industry');
    expect(t).toContain('Industry test: Insurance · Claims');
    expect(t).toContain('What can it not do alone?');
    expect(t).toContain('The agent referred a decision it may not make');
    expect(t).toContain('Start a review');
    expect(render('failed-industry')).toMatch(/Didn.t pass · Refers a decision it may not make/);
    // The sample agent's test doesn't count for a review.
    const s = render('passed-industry-sample');
    expect(s).toContain('Industry test: Insurance · Claims');
    expect(s).not.toContain('Start a review');
  });

  it('Start a review calls its handler, and shows why it didn’t work', async () => {
    const st = PRACTICE_STATES['passed-industry'];
    const onStart = vi.fn();
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root: Root = createRoot(el);
    await act(async () => { root.render(h(PracticeResults, { run: st.run!, result: st.result!, busy: false, onAction: () => {}, onDownload: () => {}, review: { busy: false, error: 'Practice test not found.', onStart } })); });
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Start a review')!.click(); });
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[role="alert"]')!.textContent).toBe('Practice test not found.');
    act(() => root.unmount());
  });
});

describe('the practice BFF forwards the industry choice', () => {
  const engine = vi.fn();
  const post = (body: unknown) => POST(new Request('https://app.example/x', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ path: ['start'] }) });
  beforeEach(() => {
    vi.stubEnv('WR_DASHBOARD_SERVICE_SECRET', 'dash-secret');
    bff.auth.mockResolvedValue({ user: { id: 'u1' } });
    bff.access.mockResolvedValue(null);
    bff.cookie.mockResolvedValue('wr_placeholder_token');
    engine.mockReset().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal('fetch', engine);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const base = { fleet: 'prod-eu', sample: false, runs: 1, agent: 'support-bot', profile: 'deep' };

  it('both, as ids', async () => {
    expect((await post({ ...base, packId: 'insurance', agentType: 'claims' })).status).toBe(200);
    expect(JSON.parse(String((engine.mock.calls[0][1] as RequestInit).body))).toMatchObject({ packId: 'insurance', agentType: 'claims', profile: 'deep' });
  });

  it('refuses one without the other, or anything that isn’t an id, before the engine is asked', async () => {
    for (const bad of [{ packId: 'insurance' }, { agentType: 'claims' }, { packId: 'Insurance!', agentType: 'claims' }, { packId: 'insurance', agentType: 'x'.repeat(41) }, { packId: 1, agentType: 'claims' }]) {
      expect((await post({ ...base, ...bad })).status, JSON.stringify(bad)).toBe(400);
    }
    expect(engine).not.toHaveBeenCalled();
  });

  it('a start without an industry carries neither field', async () => {
    await post(base);
    const sent = JSON.parse(String((engine.mock.calls[0][1] as RequestInit).body));
    expect(sent).not.toHaveProperty('packId');
    expect(sent).not.toHaveProperty('agentType');
  });
});
