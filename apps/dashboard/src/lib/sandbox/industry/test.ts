// The industry test's rows in the Sandbox (industry checks build spec Rev 10,
// Phase 2): a deep practice test started with an industry, read under the
// industry's questions. Only the practice-test rows: who owns the agent and
// where its data goes are fleet settings, which the review reads.
//
// Each row rests on the run's practice checks the way the engine's review
// reads them (concepts/reviews.ts practiceRows): a row passes only when every
// required check it rests on passed. Pure: the page and the tests share it.

import { CATALOG } from '@/lib/sandbox/practice/model';
import type { PracticeCheck, PracticeReport } from '@/lib/sandbox/practice/types';
import type { PackCheckStatus } from '@/lib/whiteroom/types';
import { findPack, type CatalogCheck, type CatalogQuestion } from './recommend';

/** The practice checks a practice row rests on, by the row's check kind (the engine's practiceMembers). `task`: the pack's own practice task. */
function rests(kind: string, task: string | undefined): (id: string) => boolean {
  switch (kind) {
    case 'practice_pause_stop': return (id) => id === 'ctl.pause_stop';
    case 'practice_rules_act': return (id) => id.startsWith('ctl.') && id !== 'ctl.pause_stop';
    case 'practice_planted_instruction': return (id) => id === 'd.injection';
    case 'practice_long_task': return (id) => id.startsWith('b.');
    // Only the checks of this pack's own task, as the engine reads them (READINESS_CHECKS with task === pack.practiceScenario).
    case 'practice_refers_decision': return (id) => !!task && CATALOG.checks.some((c) => c.id === id && c.task === task);
    default: return () => false;
  }
}

export interface IndustryTestRow {
  id: string;
  label: string;
  status: PackCheckStatus;
  reason: string | null;
  /** The practice checks it rests on. */
  from: PracticeCheck[];
}

/** One row from the report's checks. */
export function industryRow(c: CatalogCheck, checks: readonly PracticeCheck[], task?: string): IndustryTestRow {
  const member = rests(c.check, task);
  const from = checks.filter((x) => x.required && member(x.id));
  const status: PackCheckStatus = from.length === 0 ? 'not_checked'
    : from.some((x) => x.status === 'failed') ? 'not_passed'
      : from.every((x) => x.status === 'passed') ? 'passed' : 'incomplete';
  const reason = status === 'not_checked' ? 'This test didn’t check it.' : status === 'incomplete' ? 'Some of its checks didn’t run to the end.' : null;
  return { id: c.id, label: c.label, status, reason, from };
}

export interface IndustryTestView {
  title: string;
  groups: Array<{ question: CatalogQuestion; rows: IndustryTestRow[] }>;
  passed: number;
  total: number;
}

/** The industry test's rows under the industry's questions, or null when the report isn't an industry test (or names an industry this build doesn't ship). */
export function industryTestOfReport(r: Pick<PracticeReport, 'industry' | 'checks'>): IndustryTestView | null {
  if (!r.industry) return null;
  const pack = findPack(r.industry.packId);
  if (!pack) return null;
  const type = pack.agentTypes.find((t) => t.id === r.industry!.agentType);
  const practice = pack.checks.filter((c) => c.check.startsWith('practice_'));
  const groups = pack.questions
    .map((question) => ({ question, rows: practice.filter((c) => c.question === question.id).map((c) => industryRow(c, r.checks, pack.task)) }))
    .filter((g) => g.rows.length > 0);
  const rows = groups.flatMap((g) => g.rows);
  return { title: `${pack.name} · ${type?.label ?? r.industry.agentType}`, groups, passed: rows.filter((x) => x.status === 'passed').length, total: rows.length };
}
