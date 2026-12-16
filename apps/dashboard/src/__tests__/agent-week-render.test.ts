// Agent page › the four tiles (last 7 days) and Rules on this agent.
import { describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import type { GovernanceRule } from '@/lib/whiteroom/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
const { AgentWeekCard } = await import('@/components/agent/AgentWeekCard');
const { RulesOnAgent, restLine } = await import('@/components/agent/RulesOnAgent');
const { weekTokens } = await import('@/lib/agent-detail');
const { outOfTen, scoreParts, scoreWorking } = await import('@/lib/agent-scores');

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('Last 7 days on the agent page', () => {
  it('shows input without and with WhiteRoom, rule activity and the score with its parts', () => {
    const html = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview: {
      input: 53_400, saved: 225_800, rules: { blocks: 2, wouldBlocks: 58 },
      score: { agentId: 'a', calls: 10, completeRate: 100, costDiligence: null, speedScore: 57, score: 8 },
    } }));
    const t = text(html);
    // Each tile prints one number; the exact figures are in the chart's reading (and its hover and Table view).
    expect(t).toContain('Input saved 81% Without · with WhiteRoom');
    expect(html).toContain('aria-label="Input in the last 7 days. Input without WhiteRoom, est. 279K. With WhiteRoom 53.4K, 226K less (81%)."');
    expect(t).toContain('Control activity 2 blocked');
    expect(t).toContain('58 would have acted');
    // Every tile's Table view is an icon button that names its tile.
    for (const name of ['Input saved', 'Score', 'Control activity']) expect(html).toContain(`aria-label="Table view: ${name}" title="Table view"`);
    // The ring shows the number and names it to screen readers; the words beside it don't repeat it.
    expect(html).toContain('aria-label="Score 8 out of 10"');
    expect(html).not.toMatch(/wr-score-ring"[^>]*aria-hidden/);
    expect(t).not.toContain('8 out of 10');
    // The three parts sit beside the ring as thin bars; a part with no score is an empty outlined bar.
    expect(t).toContain('Clean calls Speed Cost How is the score worked out?');
    expect(html).toContain('aria-label="Score parts, each out of 10: Clean calls 10 of 10, Speed 5.7 of 10, Cost not scored"');
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>How is the score worked out\?/);
    // The table and the worked sum sit under the tiles, closed until asked for.
    expect(html).toMatch(/<section id="[^"]+" class="[^"]*" hidden="" aria-label="How the score is worked out"/);
    expect(t).toContain('Clean calls 10 of 10');
    expect(t).toContain('Speed 5.7 of 10');
    expect(t).toContain('Cost not scored');
    expect(t).toContain('Needs a task type and a finished call.');
    expect(t).toContain('(10 + 5.7) ÷ 2 = 7.85 → 8');
  });

  it('links Control activity to this agent’s runs with rule activity, only when there is some', () => {
    const link = (rules?: { blocks: number; wouldBlocks: number }) => {
      const el = new Window().document.createElement('div');
      el.innerHTML = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'lead agent', preview: { rules } }));
      return [...el.querySelectorAll('a[href^="/runs"]')];
    };
    // Both counts are printed, as one link to Audit.
    expect(link({ blocks: 2, wouldBlocks: 58 }).map((a) => a.getAttribute('href'))).toEqual(['/runs?agent=lead%20agent&show=rules']);
    expect(link({ blocks: 2, wouldBlocks: 58 }).map((a) => a.textContent)).toEqual(['2 blocked · 58 would have acted']);
    expect(link({ blocks: 0, wouldBlocks: 0 })).toEqual([]);
    expect(link(undefined)).toEqual([]);
  });

  it('shows — when a read failed, never 0, and no score breakdown without a score', () => {
    const t = text(renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview: {} })));
    expect(t).toContain('Input saved —');
    expect(t).toContain('Score —');
    expect(t).toContain('Control activity —');
    expect(t).not.toContain('How is the score');
  });

  it('still says what was saved when the input is unknown, with no %', () => {
    const t = text(renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview: { saved: 1_876_009 } })));
    expect(t).toContain('Input saved 1.88M saved');
    expect(t).not.toContain('%');
  });

  it('works out the input figures from the input sent, or none when either read is unknown', () => {
    expect(weekTokens(undefined)).toBeNull();
    expect(weekTokens({ saved: 5 })).toBeNull();
    expect(weekTokens({ input: 5 })).toBeNull();
    expect(weekTokens({ input: 0, saved: 0 })).toEqual({ without: 0, used: 0, saved: 0, pct: 0 });
    expect(weekTokens({ input: 25, saved: 75 })).toEqual({ without: 100, used: 25, saved: 75, pct: 75 });
    // As prod's lead-agent: 1.36M input, mostly cached, against 1.88M saved is 58%, not
    // the 96% the 81.8K tokens its tasks reported would give.
    expect(weekTokens({ input: 1_363_960, saved: 1_876_009 })?.pct).toBe(58);
  });

  it('offers "Set a task type" on the Cost row when the agent has none', () => {
    const html = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', hasTaskType: false, onSetTaskType: () => {}, preview: {
      score: { agentId: 'a', calls: 10, completeRate: 100, costDiligence: null, speedScore: 57, score: 8 },
    } }));
    expect(text(html)).toContain('Set a task type to include it.');
    const withType = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', hasTaskType: true, onSetTaskType: () => {}, preview: {
      score: { agentId: 'a', calls: 10, completeRate: 100, costDiligence: null, speedScore: 57, score: 8 },
    } }));
    expect(text(withType)).not.toContain('Set a task type');
  });

  it('names the parts as the wheel does, scored ones first, on a 0-10 scale', () => {
    const parts = scoreParts({ completeRate: 1, costDiligence: 2, speedScore: 3 });
    expect(parts.map((p) => [p.label, p.value])).toEqual([['Clean calls', 1], ['Speed', 3], ['Cost', 2]]);
    expect([outOfTen(100), outOfTen(57), outOfTen(0), outOfTen(84.6)]).toEqual(['10', '5.7', '0', '8.46']);
  });

  it('works the score out as the rounded average of the scored parts', () => {
    expect(scoreWorking([{ value: 100 }, { value: 57 }, { value: null }])).toEqual({ sum: '(10 + 5.7) ÷ 2 = 7.85 → 8', score: 8 });
    expect(scoreWorking([{ value: 40 }])).toEqual({ sum: '4 → 4', score: 4 });
    expect(scoreWorking([{ value: null }])).toBeNull();
    // Unrounded parts, so the sum ends on the score the ring shows (8.46 → 8, not 8.5 → 9).
    expect(scoreWorking([{ value: 84.6 }, { value: 84.6 }])).toEqual({ sum: '(8.46 + 8.46) ÷ 2 = 8.46 → 8', score: 8 });
    // Enough places that the rounding shows.
    expect(scoreWorking([{ value: 74.96 }, { value: 74.96 }])?.sum).toBe('(7.496 + 7.496) ÷ 2 = 7.496 → 7');
    // The result is rounded from the true mean, and the mean prints with enough places to show it.
    expect(scoreWorking([{ value: 74.99 }, { value: 74.999 }])?.sum).toBe('(7.499 + 7.5) ÷ 2 = 7.499 → 7');
    expect(scoreWorking([{ value: 74.996 }, { value: 74.996 }])?.sum).toBe('(7.5 + 7.5) ÷ 2 = 7.4996 → 7');
    expect(scoreWorking([{ value: 75 }, { value: 75 }])?.sum).toBe('(7.5 + 7.5) ÷ 2 = 7.5 → 8');
  });
});

describe('Rules on this agent', () => {
  const base = { fleetId: 'f', changedBy: 'x', changedAt: '2026-10-01T00:00:00Z', version: 1, response: 'block' as const };
  const rules: GovernanceRule[] = [
    { ...base, id: 'r1', ruleType: 'loop_breaker', mode: 'enforce', appliesTo: 'all', params: { threshold: 100, scope: 'run', ignoreTools: [] } },
    { ...base, id: 'r2', ruleType: 'call_rate', mode: 'watch', appliesTo: ['a'], params: { maxCalls: 60 } },
    { ...base, id: 'r3', ruleType: 'call_rate', mode: 'watch', appliesTo: ['other'], params: { maxCalls: 5 } },
    { ...base, id: 'r4', ruleType: 'tool_list', mode: 'off', appliesTo: 'all', params: { blockedTools: [] } },
    { ...base, id: 'r5', ruleType: 'call_rate', mode: 'off', appliesTo: 'all', params: { maxCalls: 30 } },
    // In Watch, but nothing picked: Controls puts it under "Off and not set up".
    { ...base, id: 'r6', ruleType: 'tool_list', mode: 'watch', appliesTo: ['a'], params: { blockedTools: [] } },
  ];

  it('lists the rules that are on and set up, linked to Controls, and counts the rest as Controls does', () => {
    const html = renderToStaticMarkup(h(RulesOnAgent, { fleetId: 'f', agentId: 'a', preview: rules }));
    expect(html).toContain('href="/controls?rule=r1"');
    expect(html).toContain('href="/controls?rule=r2"');
    expect(html).not.toContain('rule=r3');
    expect(html).not.toContain('rule=r6');
    expect(html).toContain('href="/controls?agent=a"');
    const t = text(html);
    expect(t).toContain('Enforce');
    // Drawn with Controls' mode badge: Enforce filled, Watch as a ring.
    expect(html).toMatch(/<span class="ctl-mtag is-block">Enforce/);
    expect(html).toContain('<span class="ctl-mtag">Watch</span>');
    expect(t).toContain('Over 60 calls a minute');
    // The count stays in sight with the row open.
    expect(t).toContain('On and set up 2 Open in Controls →');
    expect(t).toContain('Also 1 rule is Off. 2 aren’t set up yet.');
  });

  it('words the rules it doesn’t list, one or many of each', () => {
    expect(restLine(0, 0)).toBe('');
    expect(restLine(1, 0)).toBe('1 rule is Off.');
    expect(restLine(3, 0)).toBe('3 rules are Off.');
    expect(restLine(0, 1)).toBe('1 rule isn’t set up yet.');
    expect(restLine(0, 7)).toBe('7 rules aren’t set up yet.');
    expect(restLine(1, 1)).toBe('1 rule is Off. 1 isn’t set up yet.');
    expect(restLine(2, 7)).toBe('2 rules are Off. 7 aren’t set up yet.');
  });

  it('says so when none are on', () => {
    const t = text(renderToStaticMarkup(h(RulesOnAgent, { fleetId: 'f', agentId: 'a', preview: [rules[4]] })));
    expect(t).toContain('No rules are on for this agent. 1 rule is Off.');
    const unset = text(renderToStaticMarkup(h(RulesOnAgent, { fleetId: 'f', agentId: 'a', preview: [rules[5]] })));
    expect(unset).toContain('No rules are on for this agent. 1 rule isn’t set up yet.');
  });
});

describe('one score on the card', () => {
  it('shows the score worked out from the parts in the ring, the words and the sum, even if the engine rounded differently', () => {
    const html = renderToStaticMarkup(h(AgentWeekCard, { fleetId: 'f', agentId: 'a', preview: {
      score: { agentId: 'a', calls: 10, completeRate: 100, costDiligence: null, speedScore: 57, score: 3 },
    } }));
    const t = text(html);
    // The ring carries the worked-out score; the engine's 3 is shown nowhere.
    expect(html).toContain('aria-label="Score 8 out of 10"');
    expect(t).toContain('= 7.85 → 8');
    expect(html).not.toContain('Score 3 out of 10');
  });
});
