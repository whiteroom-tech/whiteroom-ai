// The business case row's one line (Agent ROI MVP §6), written on the server from a plan's
// expected scenario. Pure, so the tests and the dev preview use the same words.

import { calculateScenario, type ScenarioResult } from './calc';
import { money, wholeHours } from './format';
import type { BusinessCaseTag } from './marker';
import type { Scenario } from './plan';

/** Basis points as a short percent: 9500 -> "95%", 9450 -> "94.5%". */
const pct = (bps: number) => `${(bps / 100).toFixed(1).replace(/\.0$/, '')}%`;

function paybackWords(r: ScenarioResult): string {
  const p = r.payback;
  if (p.kind === 'months') return `pays back month ${p.month}`;
  if (p.kind === 'no_setup') return 'no setup to recover';
  return 'doesn’t pay back in 12 months';
}

/**
 * One plan's headline, from its expected scenario. Falling quality leads, even when the cash
 * looks good. A blank spending change reads "cash unknown", never $0.
 */
export function planHeadline(expected: Scenario): { line: string; tag: BusinessCaseTag | null } {
  const r = calculateScenario(expected);
  if (r.qualityFalls && expected.acceptanceBeforeBps !== null && expected.acceptanceAfterBps !== null) {
    return { line: `accepted cases fall from ${pct(expected.acceptanceBeforeBps)} to ${pct(expected.acceptanceAfterBps)}`, tag: 'review_quality' };
  }
  if (r.cashNetCents === null) {
    return { line: `${wholeHours(r.releasedHoursTenths)} ${r.staffTimeUp ? 'more ' : ''}staff hours a month · cash unknown`, tag: null };
  }
  return { line: `${money(r.cashNetCents, true)} year one · ${paybackWords(r)}`, tag: null };
}
