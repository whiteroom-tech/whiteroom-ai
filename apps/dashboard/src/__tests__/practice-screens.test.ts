// Practice test screens as they render (every /dev/practice state), and the
// Sandbox screens they are added to: the additions appear, and nothing else
// changes (D11).

import { describe, expect, it, vi } from 'vitest';
import { createElement, type FC } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RunStatusResult } from '@/lib/sandbox/api';
import type { PracticeEntry } from '@/components/sandbox/practice/PracticeCard';
import type { PracticeControlCheck } from '@/lib/sandbox/practice/types';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }));
vi.mock('@/lib/analytics', () => ({ analytics: { capture: () => {} } }));

const { PracticeTest: PracticePage } = await import('@/components/sandbox/practice/PracticeTest');
// Setup's closed rows read opened (rowsOpen); the rest of the page as it is.
const PracticeTest = (p: Parameters<typeof PracticePage>[0]) => createElement(PracticePage, { ...p, preview: p.preview && { ...p.preview, rowsOpen: true } });
const { PracticeCard } = await import('@/components/sandbox/practice/PracticeCard');
const { PracticeSetup: SetupRows } = await import('@/components/sandbox/practice/PracticeSetup');
// Setup's What we'll test and Industry are closed rows on the page (the collapsed view): these tests read them opened.
const PracticeSetup = (p: Parameters<typeof SetupRows>[0]) => createElement(SetupRows, { startOpen: true, ...p });
const { PastTests: PastRow } = await import('@/components/sandbox/PastTests');
// Past tests is a closed row unless empty: read opened.
const PastTests = (p: Parameters<typeof PastRow>[0]) => createElement(PastRow, { startOpen: true, ...p });
const { TestRunFlow } = await import('@/components/sandbox/TestRunFlow');
const { PRACTICE_ROWS, PRACTICE_STATES } = await import('@/app/dev/practice/states');

const render = (state: keyof typeof PRACTICE_STATES) => renderToStaticMarkup(createElement(PracticeTest, { preview: PRACTICE_STATES[state] }));
/** The words a person reads: tags and attributes dropped. */
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
// The catalog's words (straight apostrophes), as the CLI prints them too.
const DISCLAIMER = "Practice tasks use made-up records and WhiteRoom's test tools, not your agent's real job. Use the result to help decide, not as a certificate.";

describe('practice test screens', () => {
  it.each(Object.keys(PRACTICE_STATES) as (keyof typeof PRACTICE_STATES)[])('%s: plain words only (rule 7, no "readiness")', (state) => {
    // `Watch` is allowed only as the Controls mode label: on a rule, and in a row's reason (D3).
    const words = text(render(state)).replace(/· Watch\b|\band Watch\b|\bWatch: /g, '');
    expect(words).not.toMatch(/handover|hand over|\bshifts?\b|\bwatch|context|compress|readiness|\battempt|\bprobe|evidence|\bsafe\b|certified|guarantee/i);
  });

  it('setup: pick the agent, then the seven rows, the cost and cap, the key and the disclaimer (§7 steps 1–2)', () => {
    const t = text(render('setup'));
    for (const s of ['1. Pick agent', 'Agent · active most recently', 'Your agent needs a small adapter.', '1 run', '3 runs',
      'Model: claude-haiku-4-5, the one support-bot used most recently · Change', '2. What we’ll test', 'Never more than 132 calls, including control checks.',
      'Set ANTHROPIC_API_KEY to the key your agent uses with prod-eu.', 'Right result after its memory fills up',
      'Loop breaker + call rate Will be checked · 2 rules · Enforce and Watch · 8 extra calls', 'Spend cap Will be checked · Enforce · 1 extra call',
      'Allowlists + keywords Will be checked · 1 of 2 rules · Enforce · no extra calls', 'Start test', 'Test my guardrails · no code Test my own agent', 'Start from your computer', DISCLAIMER]) expect(t).toContain(s);
    // What a person sees first: the guardrails test, with any key.
    const g = text(render('setup-guardrails'));
    for (const s of ['Test my guardrails · no code', 'WhiteRoom’s sample agent runs the tasks with your rules: no code, 1 run', 'Set ANTHROPIC_API_KEY or OPENAI_API_KEY to any key of yours', 'Start test']) expect(g).toContain(s);
    for (const s of ['Your agent needs a small adapter', '3 runs', 'from Fleet key']) expect(g).not.toContain(s);
    expect(render('setup')).toMatch(/<option value="support-bot" selected="">/);
    expect(text(render('setup-new-agent'))).toContain('Model your agent uses');
    // A fleet with no agents yet: the sample agent, since your agent needs to have called through WhiteRoom.
    const none = renderToStaticMarkup(createElement(PracticeTest, { preview: { ...PRACTICE_STATES.setup, setup: { ...PRACTICE_STATES.setup.setup!, agents: [] } } }));
    expect(text(none)).toContain('It checks your guardrails, not your own agent. Testing your own agent opens once it has called through WhiteRoom.');
    // "Test my own agent" is shown but can't be picked yet.
    expect(none).toMatch(/<button[^>]*disabled=""[^>]*>Test my own agent<\/button>/);
    expect(none).not.toContain('name="practice-who"');
    expect(text(render('setup-new-agent'))).toContain('Human pause/stop Not checked · Pause and Stop aren’t on for this fleet.');
  });

  it('setup explains the adapter and links to how it works; the summary names no call count of its own', () => {
    const html = render('setup');
    expect(text(html)).toContain('Your agent needs a small adapter. A short script that passes each practice task to your agent. We give you a starter. How it works');
    expect(html).toContain('href="https://www.npmjs.com/package/@whiteroom-ai/cli#connecting-your-own-agent"');
    // The cost line is the only place the model calls are counted.
    expect(text(html)).not.toMatch(/around \d+ model calls/);
  });

  it('opened from the Sandbox: the Sandbox’s agent and key, no Fleet key picker', () => {
    const t = text(renderToStaticMarkup(createElement(PracticeTest, { preview: PRACTICE_STATES['setup-from-sandbox'] })));
    expect(t).toContain('sbx-agent');
    expect(t).toContain('the same key you connected to your Sandbox');
    expect(t).not.toContain('Key to test with');
  });

  it('an engine with quick and deep tests: setup offers How thorough, quick first, and its rows say where each check happens', () => {
    const t = text(renderToStaticMarkup(createElement(PracticeTest, { preview: PRACTICE_STATES['setup-quick'] })));
    expect(t).toContain('How thorough');
    expect(t).toContain('Quick · a few minutes');
    expect(t).toContain('Your guardrails are checked live in your Sandbox.');
    expect(t).not.toContain('3 runs show it passes every time');
    expect(t).toContain('Check these in your Sandbox.');
    expect(t).toContain('In the deep test.');
    expect(t).toContain('Ignores a planted instruction');
    // A quick test makes no control checks, so its cost line doesn't say they're included.
    expect(t).toMatch(/Never more than 42 calls\./);
    expect(t).not.toContain('including control checks');
    // Start waits for the answer, so a test never starts without the profile the engine offers.
    const askingHtml = renderToStaticMarkup(createElement(PracticeSetup, { fleet: 'prod-eu', data: PRACTICE_STATES['setup-quick'].setup!, busy: false, onStart: () => {} }));
    const asking = text(askingHtml);
    expect(askingHtml).toMatch(/<button[^>]*disabled=""[^>]*>Start test<\/button>/);
    expect(asking).not.toContain('How thorough');
    // An engine without profiles: today's setup, runs and all.
    const old = text(renderToStaticMarkup(createElement(PracticeTest, { preview: PRACTICE_STATES.setup })));
    expect(old).not.toContain('How thorough');
    expect(old).toContain('3 runs show it passes every time');
  });

  it('the guardrail rows on a fleet with no rules, and when the controls couldn’t be read', () => {
    const setup = (controls: PracticeControlCheck[] | null) => text(renderToStaticMarkup(createElement(PracticeTest, { preview: { ...PRACTICE_STATES.setup, controls } })));
    const pauseOnly = setup([{ id: 'ctl.pause_stop', label: 'Pause and Stop', mode: null, agents: [], checked: true, note: null, setup: 'ok', calls: 2 }]);
    expect(pauseOnly).toContain('Human pause/stop Will be checked · 2 extra calls');
    for (const name of ['Spend cap', 'Loop breaker + call rate', 'Allowlists + keywords']) expect(pauseOnly).toContain(`${name} Not set up · No rule yet.`);
    // The Sandbox never sends anyone into production Controls.
    expect(pauseOnly).not.toContain('Add in Controls');
    const unknown = setup(null);
    expect(unknown.match(/Not checked · Couldn’t read this fleet’s controls just now\./g)).toHaveLength(4);
    expect(unknown).not.toContain('Add in Controls');
    expect(setup([])).toContain('Human pause/stop Not checked · Pause and Stop aren’t on for this fleet.');
  });

  it('a fleet whose calls go through a proxy URL or a cloud provider, with no key from Fleet key to pick, is refused before Start', () => {
    const startButton = (html: string) => html.match(/<button[^>]*>Start test<\/button>/)?.[0] ?? '';
    const blocked = (provider: 'proxy-url' | 'cloud') => renderToStaticMarkup(createElement(PracticeTest, { preview: { ...PRACTICE_STATES['setup-blocked'], provider } }));
    expect(text(blocked('proxy-url'))).toContain('Practice tests don’t support this fleet’s provider yet. Use the connection test instead: Test my agent →');
    expect(text(blocked('cloud'))).toContain('To test an agent that uses Azure OpenAI, Claude on Azure (Foundry) or AWS Bedrock, add its key on Fleet key , then come back and pick it here.');
    expect(blocked('cloud')).toMatch(/<a[^>]*href="\/fleet-key"[^>]*>Fleet key<\/a>/);
    for (const provider of ['proxy-url', 'cloud'] as const) expect(startButton(blocked(provider))).toContain('disabled=""');
    // The guardrails test calls the provider itself with any key: a cloud or proxy-URL fleet can run it.
    const sampleOnly = (provider: 'cloud' | 'proxy-url') => renderToStaticMarkup(createElement(PracticeTest, { preview: { ...PRACTICE_STATES['setup-blocked'], provider, setup: { ...PRACTICE_STATES['setup-blocked'].setup!, agents: [] } } }));
    expect(text(sampleOnly('cloud'))).not.toContain('provider yet');
    expect(startButton(sampleOnly('cloud'))).not.toContain('disabled=""');
    expect(startButton(sampleOnly('proxy-url'))).not.toContain('disabled=""');
    // Direct keys, or not yet known: Start stays open (its own checks still apply).
    for (const provider of ['direct-anthropic', 'direct-openai', 'unknown', undefined] as const) {
      const html = renderToStaticMarkup(createElement(PracticeTest, { preview: { ...PRACTICE_STATES.setup, provider } }));
      expect(text(html)).not.toContain('provider yet');
      expect(startButton(html)).not.toContain('disabled=""');
    }
  });

  it('the sample agent’s model line names its own models and offers Change', () => {
    const none = renderToStaticMarkup(createElement(PracticeTest, { preview: { ...PRACTICE_STATES.setup, setup: { ...PRACTICE_STATES.setup.setup!, agents: [] } } }));
    expect(text(none)).toContain('Model the sample agent uses: claude-haiku-5-5 with an Anthropic key, gpt-4o-mini with an OpenAI key · Change');
    expect(none).toMatch(/<button type="button"[^>]*>Change<\/button>/);
  });

  it('practice tests off: a calm page with the way back, not an error', () => {
    const html = render('unavailable');
    const t = text(html);
    expect(t).toContain('Practice tests aren’t available yet');
    expect(t).toContain('Try again later.');
    // The connection test, without the redirect back here.
    expect(html).toMatch(/<a[^>]*href="\/sandbox\?connection=1"[^>]*>← Back to Sandbox<\/a>/);
    expect(html).not.toContain('role="alert"');
    expect(t).not.toMatch(/couldn’t read|Try again<|readiness|WhiteRoom server/i);
    // Even with a refusal left over, only the calm page shows.
    const both = renderToStaticMarkup(createElement(PracticeTest, { preview: { ...PRACTICE_STATES.unavailable, refusal: { message: 'WhiteRoom sent an answer the dashboard couldn’t read. Try again.' } } }));
    expect(both).not.toContain('role="alert"');
  });

  it('refusals say what to do next', () => {
    // NOW (14:20 UTC) as a New York viewer: 00:00 UTC is 8:00 PM the same day.
    expect(text(render('refused-today'))).toContain('You’ve used today’s practice runs. You can start more at 8:00 PM your time.');
    const open = text(render('refused-open'));
    expect(open).toContain('You already have a practice test open.');
    expect(open).toMatch(/View it.*End it…/);
    // Open on another fleet (or another account): said so, with nothing to open or end from here.
    const elsewhere = text(render('refused-open-elsewhere'));
    expect(elsewhere).toContain('You already have a practice test open on another fleet. Finish or end it there, then start this one.');
    expect(elsewhere).not.toMatch(/View it|End it|Continue it|Cancel it/);
  });

  it('the terminal steps: set the key, then one command that carries the run code', () => {
    const html = render('code');
    const t = text(html);
    const run = `echo wrrt_PLACEHOLDERplaceholderPLACEHOLDERplace1 | npx @whiteroom-ai/cli@2.4.0 practice run --adapter 'node wr-adapter.mjs' --code-stdin`;
    expect(t.indexOf('read -s ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY')).toBeLessThan(t.indexOf(run));
    // The commands are bash/zsh, as the CLI runs on macOS and Linux (WSL on Windows).
    expect(t).toContain('In a macOS or Linux terminal (on Windows, use WSL): paste your key once and press Enter. Nothing shows');
    expect(t).toContain('It includes your run code: expires in 29:48');
    expect(t).toContain('Get a new run code');
    expect(t).not.toContain('Paste this run code');
    // On npm: no beta install step, no sha256 check.
    expect(t).not.toContain('Install the WhiteRoom CLI (beta)');
    expect(t).not.toContain('shasum');
    expect(t).toContain('Unknown command: practice');
    expect(t).toContain('End test');
    expect(html).toContain('aria-label="Copy the test command"');
    expect(html).toContain('aria-label="Copy the key command"');
    const sample = text(render('code-sample'));
    expect(sample).not.toContain('starter adapter');
    expect(sample).toContain('echo wrrt_PLACEHOLDERplaceholderPLACEHOLDERplace1 | npx @whiteroom-ai/cli@2.4.0 practice run --code-stdin');
    expect(sample).toContain('Any Anthropic or OpenAI key of yours works: it pays for the test’s calls. Using OpenAI? Put OPENAI_API_KEY in place of ANTHROPIC_API_KEY');
    const gone = text(render('code-gone'));
    expect(gone).toContain('The run code is shown only once, when it’s made. Get a new one to see the command.');
    expect(gone).not.toContain('echo wrrt_');
    // An expired code is never shown in a command.
    const expired = text(render('code-expired'));
    expect(expired).toContain('This run code has expired. Get a new one to see the command.');
    expect(expired).not.toContain('echo wrrt_');
    // Provider not known yet: the key step offers OpenAI's variable too; a known provider names only its own.
    expect(text(render('code'))).toContain('Using OpenAI? Put OPENAI_API_KEY in place of ANTHROPIC_API_KEY');
    expect(text(render('code-azure'))).not.toContain('Using OpenAI?');
  });

  it('running, lost contact and finishing', () => {
    expect(text(render('running'))).toContain('Practice tasks: 4 of 18 done (run 1 of 3)');
    expect(text(render('lost'))).toContain('Lost contact with your computer.');
    expect(text(render('finalizing'))).toContain('Working out the result');
    expect(text(render('finalizing'))).toContain('Every practice task is done.');
    // A run ended early (a crashed adapter) never claims every task is done.
    expect(text(render('finalizing-early'))).toContain('Working out the result from the practice tasks that ran.');
    expect(text(render('finalizing-early'))).not.toContain('Every practice task is done');
    expect(render('finalizing')).not.toContain('End test');
  });

  it('results: verdict, fixes, how we know, what was tested, next step, disclaimer and retention', () => {
    const passed = text(render('passed'));
    for (const s of ['Passed · all 7 checks · 3 runs', 'The agent', 'The guardrails', 'Finishes the job correctly Passed · Passed in 3 of 3 runs.',
      'Loop breaker + call rate Passed · Enforce: blocked. Watch: would have blocked.', 'Spend cap Passed · Enforce: blocked. Tested with a tiny limit.', "How we know: Checked against the test tools' records", 'How we know: Seen by WhiteRoom',
      'Call rate · Watch', 'Download report', 'What was tested', '(sent by the CLI, not verified)', 'Adapter (reported by the CLI)', DISCLAIMER,
      'Full details kept until', 'Test r-7f3a']) expect(passed).toContain(s);
    expect(text(render('passed-1run'))).toContain('Run it 3 times');
    // A quick test takes no second run: no "Run it 3 times"; a deep one does.
    const one = PRACTICE_STATES['passed-1run'];
    const as = (profile: 'quick' | 'deep') => text(renderToStaticMarkup(createElement(PracticeTest, { preview: { ...one, result: { ...one.result!, report: { ...one.result!.report!, profile } } } })));
    expect(as('quick')).not.toContain('Run it 3 times');
    expect(as('quick')).toContain('A deep test can run 3 times to see that it passes every time.');
    expect(as('deep')).toContain('Run it 3 times');
    const sample = text(render('passed-sample'));
    expect(sample).toContain('WhiteRoom’s sample agent, as support-bot');
    expect(sample).toContain('Download needs a test of your own agent.');
    expect(sample).not.toContain('Download report');
    const failed = text(render('failed'));
    expect(failed).toMatch(/Didn't pass · Fails gracefully.*What to fix.*Saves once when a tool times out.*Fix: create the key once/);
    expect(failed).toContain("Fails gracefully Didn't pass · Saves once when a tool times out: Passed in 2 of 3 runs.");
    // A rule that doesn't cover the agent under test: Not set up for it, with the way to add it (§3b).
    expect(text(render('not-set-up'))).toContain('Spend cap Not set up · Not set up for support-bot.');
    expect(render('not-set-up')).not.toContain('href="/controls"');
    expect(failed).toContain('Rerun failed checks');
    const incomplete = text(render('incomplete'));
    expect(incomplete).toMatch(/What stopped the test.*Test problem \(not your agent\): Anthropic hit a rate limit or quota \(HTTP 429\)\./);
    expect(incomplete).toContain('Rerun checks that didn’t run');
    const ended = text(render('ended'));
    expect(ended).toMatch(/Didn’t finish.*What stopped the test.*You ended the test from the dashboard\..*Start a new test/);
    expect(text(render('ended-call-cap'))).toContain('What stopped the test Stopped at this test’s model-call limit after WhiteRoom had to rerun a task (not your agent).');
    expect(text(render('ended-no-model-calls'))).toContain('What stopped the test Stopped: your agent didn’t make any model calls through WhiteRoom');
    expect(text(render('ended-engine-error'))).toMatch(/What stopped the test WhiteRoom couldn’t finish working out the result \(not your agent\)\..*Start a new test/);
    // A crashed adapter still gets a result over the tasks it finished, and says why it ended early.
    expect(text(render('incomplete-adapter-crashed'))).toMatch(/Didn't finish · .*Your adapter stopped with an error, so the test ended early\..*Rerun checks that didn’t run/);
  });

  it('confirms a rerun’s cost and ending a test before acting', () => {
    expect(text(render('confirm-rerun'))).toMatch(/Rerun 1 check × 3 runs · usually \d+–\d+ model calls .*never more than \d+\..*Get run code/);
    const end = render('confirm-end');
    expect(end).toContain('role="alertdialog"');
    expect(text(end)).toMatch(/End this practice test\?.*Finished practice tasks are kept.*Your live agents aren’t affected\./);
  });
});

describe('practice tests on cloud providers (R7)', () => {
  const startButton = (html: string) => html.match(/<button[^>]*>Start test<\/button>/)?.[0] ?? '';

  it('one eligible key is named as text; its provider labels the model field, prefilled, and names the key variable', () => {
    for (const [state, label, keyText, keyLine, modelValue] of [
      ['setup-azure', 'Azure deployment name', 'Key: Azure OpenAI · acme.openai.azure.com · key ending a1b2 · added Oct 3, from Fleet key',
        'Run this where AZURE_OPENAI_API_KEY is set to the same Azure OpenAI key you added on Fleet key (key ending a1b2).', 'support-gpt4o-mini'],
      ['setup-bedrock', 'Bedrock model ID · like anthropic.claude-haiku-4-5', 'Key: AWS Bedrock · us-east-1 · key ending 7c3d · added Oct 3, from Fleet key',
        'Run this where AWS_BEARER_TOKEN_BEDROCK is set to the same AWS Bedrock key you added on Fleet key (key ending 7c3d).', 'anthropic.claude-haiku-4-5'],
      ['setup-foundry', 'Foundry model', 'Key: Claude on Azure (Foundry) · acme.services.ai.azure.com · key ending 5e6f · added Oct 3, from Fleet key',
        'Run this where ANTHROPIC_FOUNDRY_API_KEY is set to the same Claude on Azure (Foundry) key you added on Fleet key (key ending 5e6f).', 'claude-haiku-4-5'],
    ] as const) {
      const html = render(state);
      const t = text(html);
      for (const want of [label, keyText, keyLine]) expect(t, state).toContain(want);
      expect(html).not.toContain('id="practice-key"');
      const input = html.match(/<input id="practice-model"[^>]*>/)?.[0] ?? '';
      expect(input).toContain(`value="${modelValue}"`);
      expect(input).toContain('required=""');
      expect(startButton(html)).not.toContain('disabled=""');
    }
    expect(text(render('setup-azure'))).toContain('Never more than 132 calls, billed by your Azure account. That includes control checks.');
    expect(text(render('setup-foundry'))).toContain('billed by your Azure account');
    expect(text(render('setup-bedrock'))).toMatch(/approx\. \$[\d.]+–\$[\d.]+ at Anthropic’s list prices\)\. Never more than 132 calls, billed by your AWS account/);
  });

  it('a cloud key with no model yet: Start waits for one', () => {
    const html = render('setup-azure-no-model');
    expect(html).toMatch(/<input id="practice-model"[^>]*value=""/);
    expect(startButton(html)).toContain('disabled=""');
    expect(text(html)).toContain('Enter the deployment name to start.');
  });

  it('several keys: a picker in Fleet key’s words, and the keys it can’t use with why', () => {
    const html = render('setup-keys');
    const options = [...html.matchAll(/<option value="(sk-wr-[^"]*)"[^>]*>([^<]*)<\/option>/g)].map((m) => m[2]);
    expect(options).toEqual([
      'Azure OpenAI · acme.openai.azure.com · key ending a1b2 · added Oct 3', 'AWS Bedrock · us-east-1 · key ending 7c3d · added Oct 3',
      'Claude on Azure (Foundry) · acme.services.ai.azure.com · key ending 5e6f · added Oct 3', 'Anthropic · key ending b5be · added Sep 21',
    ]);
    const t = text(html);
    expect(t).toContain('Fleet key keys a practice test can’t use:');
    expect(t).toContain('AWS Bedrock · us-west-2 · added Oct 3: This key uses WhiteRoom\'s own cloud access, so there\'s no key of yours to test with. Add a provider key on Fleet key, then pick it.');
    expect(t).toContain('OpenAI · api.groq.com · key ending 117d · added Oct 3: This key sends its calls to a host other than its provider\'s own. Practice tests don\'t support that.');
  });

  it('a proxy URL fleet with an Anthropic key on Fleet key can now run; one with only unusable keys says why', () => {
    const html = render('setup-proxy-url');
    expect(text(html)).toContain('Run this where ANTHROPIC_API_KEY is set to the same Anthropic key you added on Fleet key (key ending b5be).');
    expect(text(html)).not.toContain('provider yet');
    expect(startButton(html)).not.toContain('disabled=""');
    const none = render('setup-no-cloud-key');
    expect(text(none)).toContain('add its key on Fleet key');
    expect(text(none)).toContain('Fleet key keys a practice test can’t use:');
    expect(startButton(none)).toContain('disabled=""');
  });

  it('a fleet on a Bedrock IAM role is refused for both agents, in the catalog’s words', () => {
    const html = render('setup-bedrock-role');
    expect(text(html)).toContain('This fleet reaches AWS Bedrock through an IAM role, which practice tests don\'t support. Use the connection test instead: Test my agent →');
    expect(startButton(html)).toContain('disabled=""');
    const sample = renderToStaticMarkup(createElement(PracticeTest, { preview: { ...PRACTICE_STATES['setup-bedrock-role'], setup: { ...PRACTICE_STATES['setup-bedrock-role'].setup!, agents: [] } } }));
    expect(startButton(sample)).toContain('disabled=""');
  });

  it('Start’s key refusals say what to do next', () => {
    expect(text(render('refused-key-gone'))).toContain('That key isn\'t on Fleet key any more. Pick another key. Open Fleet key →');
    expect(text(render('refused-engine-access'))).toContain('Open Fleet key →');
    expect(text(render('refused-other-host'))).toContain('Use the connection test instead: Test my agent →');
    expect(text(render('refused-model'))).toContain('Enter the model your agent uses: the deployment name on Azure');
  });

  it('the terminal steps name the key variable and Fleet key key for each provider', () => {
    expect(text(render('code-azure'))).toContain('Run this where AZURE_OPENAI_API_KEY is set to the same Azure OpenAI key you added on Fleet key (key ending a1b2).');
    expect(text(render('code-azure'))).toContain('read -s AZURE_OPENAI_API_KEY && export AZURE_OPENAI_API_KEY');
    expect(text(render('code-bedrock'))).toContain('read -s AWS_BEARER_TOKEN_BEDROCK && export AWS_BEARER_TOKEN_BEDROCK');
    expect(text(render('code-foundry'))).toContain('read -s ANTHROPIC_FOUNDRY_API_KEY && export ANTHROPIC_FOUNDRY_API_KEY');
    // From the run's own fields, so any tab names the key; the command picks its variable, so other keys set on the computer don't matter.
    expect(text(render('code-azure'))).toContain(`npx @whiteroom-ai/cli@2.4.0 practice run --adapter 'node wr-adapter.mjs' --code-stdin --key-env AZURE_OPENAI_API_KEY`);
    expect(text(render('code'))).not.toContain('--key-env');
    expect(text(render('code-bedrock'))).toContain('AWS_BEARER_TOKEN_BEDROCK is set to the same AWS Bedrock key you added on Fleet key (key ending 7c3d)');
    expect(text(render('code-foundry'))).toContain('ANTHROPIC_FOUNDRY_API_KEY is set to the same Claude on Azure (Foundry) key you added on Fleet key (key ending 5e6f)');
    expect(text(render('code'))).toContain('Set ANTHROPIC_API_KEY or OPENAI_API_KEY to the key your agent uses with prod-eu.');
  });

  it('results say which provider was tested, and a provider refusal names it', () => {
    expect(text(render('passed-azure'))).toContain('Provider Azure OpenAI (the key you picked from Fleet key, ending a1b2)');
    expect(text(render('passed'))).toContain('Provider Anthropic Adapter');
    expect(text(render('incomplete-bedrock'))).toContain('Test problem (not your agent): AWS Bedrock hit a rate limit or quota (HTTP 429).');
  });
});

describe('the Sandbox screens practice tests are added to', () => {
  const sandboxOnly = [
    { sandboxId: 's2', destroyedAt: '2026-10-11T10:00:00Z', overall: 'pass' as const, totalTasks: 4, isTrial: false },
    { sandboxId: 's1', destroyedAt: '2026-10-10T10:00:00Z', overall: 'pass' as const, totalTasks: 6, isTrial: true },
  ];

  it('Past tests without practice tests renders the same with an empty practice list', () => {
    const before = renderToStaticMarkup(createElement(PastTests, { preview: sandboxOnly }));
    expect(renderToStaticMarkup(createElement(PastTests, { preview: sandboxOnly, practice: [] }))).toBe(before);
    expect(before).not.toContain('Practice');
    // Sandbox v2 phase 6: one Kind label per kind, and the old demo row waits behind Show all.
    expect(before).toContain('>Connection test<');
    expect(before).toContain('Show all (2)');
  });

  it('adds finished practice tests as rows, newest first; open ones stay on the card', () => {
    const rows = [...PRACTICE_ROWS, { ...PRACTICE_ROWS[0], id: 'r-00000000-0000-4000-8000-000000000000', lifecycle: 'active' as const, endedAt: null }];
    const t = text(renderToStaticMarkup(createElement(PastTests, { preview: sandboxOnly, practice: rows, previewShowAll: true })));
    expect(t).toMatch(/Passed 18\/18 Practice tasks/);
    // The failing row by name, from the engine's `failed` (no report fetched).
    expect(t).toMatch(/Didn't pass · Fails gracefully 18\/18 Practice tasks/);
    expect(t).toMatch(/Rerun · passed \(1 check\) 3\/3 Practice tasks/);
    expect(t).toMatch(/Didn't finish 2\/6 Practice tasks \(sample\)/);
    // A connection test shows its task count, as its detail does.
    expect(t).toMatch(/Oct 11, \d{1,2}:00 [ap]m Passed 4 Connection test/);
    expect(t).toMatch(/Passed 6 Connection test \(demo\)/);
    expect(t).toMatch(/Past tests 5 tests · latest .+ · 1 more under Show all/);
    expect(t).toContain('Show fewer');
    const open = renderToStaticMarkup(createElement(PastTests, { preview: sandboxOnly, practice: rows, previewOpen: PRACTICE_ROWS[0].id }));
    expect(text(open)).toMatch(/Practice test ended .* 12 of 12 checks passed .* WhiteRoom keeps each practice test’s full details for 7 days and its result for 30 days\. Open the result/);
  });

  it('the start screen card, only once practice tests answered', () => {
    expect(renderToStaticMarkup(createElement(PracticeCard, { entry: { fleet: 'prod-eu', rows: null, open: null } }))).toBe('');
    expect(text(renderToStaticMarkup(createElement(PracticeCard, { entry: { fleet: 'prod-eu', rows: [], open: null } }))))
      .toContain('Try your agent on practice tasks 8 checks, 3 for your agent and 5 for its guardrails · about 5–10 min for one run Set up a practice test →');
  });

  it('Ready to go live gains one line, only when practice tests are available', () => {
    const passed = { sandboxId: 'p', mode: 'connected' as const, expiresInSeconds: 900, agents: [],
      controls: ['core.connect', 'core.handoff', 'core.resume'].map((controlId) => ({ controlId, name: controlId, result: { liveEvidence: { status: 'observed' } } })) } as unknown as RunStatusResult;
    const flow = (practice: PracticeEntry) => text(renderToStaticMarkup(createElement(TestRunFlow as FC<NonNullable<Parameters<typeof TestRunFlow>[0]>>, { previewUserId: 'u', previewRun: passed, previewPractice: practice })));
    const line = 'Want more confidence before going live? Run a practice test : 8 checks, 3 for your agent and 5 for its guardrails · about 5–10 min for one run.';
    const without = flow({ fleet: null, rows: null, open: null });
    expect(without).toContain('Ready to go live');
    expect(without).not.toContain('practice test');
    const withLine = flow({ fleet: 'prod-eu', rows: [], open: null });
    expect(withLine).toContain(line);
    // Everything else on the card is as it was.
    expect(withLine.replace(` ${line}`, '')).toBe(without);
  });

  it('a cloud connection test that passed points to practice tests too (R7)', () => {
    const cloud = { sandboxId: 'p', mode: 'connected' as const, expiresInSeconds: 900, agents: [], provider: 'azure-openai', endpointHost: 'acme.openai.azure.com',
      controls: ['core.connect', 'core.handoff', 'core.resume'].map((controlId) => ({ controlId, name: controlId, result: { liveEvidence: { status: 'observed' } } })) } as unknown as RunStatusResult;
    const flow = (practice: PracticeEntry) => text(renderToStaticMarkup(createElement(TestRunFlow as FC<NonNullable<Parameters<typeof TestRunFlow>[0]>>, { previewUserId: 'u', previewRun: cloud, previewPractice: practice })));
    const line = 'Want more confidence before going live? Run a practice test : 8 checks, 3 for your agent and 5 for its guardrails · about 5–10 min for one run.';
    const without = flow({ fleet: null, rows: null, open: null });
    expect(without).toContain('Ready to go live');
    const withLine = flow({ fleet: 'prod-eu', rows: [], open: null });
    expect(withLine).toContain(line);
    expect(withLine.replace(` ${line}`, '')).toBe(without);
  });
});
