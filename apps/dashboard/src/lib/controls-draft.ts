// A Controls rule edit that hasn't been saved, kept for this tab so leaving the
// page (Back, Forward, a reload) doesn't lose it: browser history can't be held
// back in the App Router, so the draft waits here instead. One per fleet, in
// sessionStorage (this tab only, gone when it closes). Cleared on every
// confirmed sign-out (session-local-state): a keyword rule's draft can hold
// customer terms.

import { safeSessionGet, safeSessionRemove, safeSessionSet } from '@/lib/safe-storage';
import type { RuleDraft } from '@/lib/controls-view';
import { streakFits, trimTokensFit, trimTurnsFit } from '@/lib/controls-view';
import { isKnownRuleType } from '@/lib/governance';
import type { GovernanceRuleType } from '@/lib/whiteroom/types';

const PREFIX = 'wr_controls_draft:';

export interface SavedDraft {
  ruleId: string;
  /** The rule's version the draft was made on: a rule changed since drops it. */
  version: number;
  draft: RuleDraft;
}

/**
 * The saved draft, or null when there's none or it isn't one this build can
 * open: sessionStorage outlives deploys in a tab, and anything that reads it is
 * untrusted, so a draft the editor couldn't render never reaches it.
 */
export function readDraft(fleetId: string): SavedDraft | null {
  const raw = safeSessionGet(PREFIX + fleetId);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<SavedDraft>;
    return typeof v.ruleId === 'string' && typeof v.version === 'number' && isRuleDraft(v.draft) ? (v as SavedDraft) : null;
  } catch {
    return null;
  }
}

const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string');
const scope = (v: unknown) => v === 'run' || v === 'day';

/** Per rule type, the params the editor reads, of the right kinds (lib/whiteroom/types). Numbers it edits as text (`number`). */
const PARAMS_FIT: Record<GovernanceRuleType, (p: Record<string, unknown>) => boolean> = {
  spend_cap: (p) => scope(p.scope) && (p.unit === 'dollars' || p.unit === 'tokens'),
  loop_breaker: (p) => scope(p.scope) && strings(p.ignoreTools),
  call_rate: () => true,
  model_allowlist: (p) => strings(p.allowedModels),
  tool_list: (p) => strings(p.blockedTools),
  keyword: (p) => strings(p.keywords) && (p.where === 'incoming' || p.where === 'replies' || p.where === 'both'),
  send_limit: (p) => strings(p.tools) && strings(p.domains),
  outside_then_send: (p) => strings(p.readTools) && strings(p.sendTools),
  data_deletion: (p) => strings(p.commandTools),
  step_order: (p) => strings(p.tools) && strings(p.after),
  // A hidden list's count (valueCount) is never kept: Save never sends it, so a draft holding one isn't one the editor made.
  arg_limit: (p) => typeof p.tool === 'string' && typeof p.field === 'string' && p.valueCount === undefined
    && ((p.check === 'max' && typeof p.value === 'number') || (p.check === 'one_of' && strings(p.value))),
  // Saved values the editor shows until a new number is typed: in the engine's ranges, or the draft isn't one it made.
  block_streak: (p) => streakFits(p.threshold),
  trim_results: (p) => trimTurnsFit(p.keepRecent) && trimTokensFit(p.minTokens),
  model_route: (p) => Array.isArray(p.ladder) && p.ladder.every((e) => typeof e === 'string' || (!!e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string')),
};

/** The fields the rule editor reads, of the right kinds, with params that fit the rule type. */
function isRuleDraft(d: unknown): d is RuleDraft {
  if (!d || typeof d !== 'object') return false;
  const x = d as Record<string, unknown>;
  const params = x.params;
  if (!params || typeof params !== 'object' || Array.isArray(params)) return false;
  const fits = isKnownRuleType(x.ruleType) ? PARAMS_FIT[x.ruleType] : undefined;
  return !!fits && fits(params as Record<string, unknown>)
    && typeof x.mode === 'string' && typeof x.response === 'string'
    && typeof x.alsoNotify === 'boolean' && typeof x.number === 'string'
    // Old tool results has a second number, typed as text too.
    && (x.ruleType !== 'trim_results' || typeof x.number2 === 'string')
    && (x.appliesTo === 'all' || strings(x.appliesTo));
}

export function writeDraft(fleetId: string, saved: SavedDraft): void {
  safeSessionSet(PREFIX + fleetId, JSON.stringify(saved));
}

export function removeDraft(fleetId: string): void {
  safeSessionRemove(PREFIX + fleetId);
}

/** Every fleet's draft in this tab (a sign-out). */
export function clearDrafts(): void {
  if (typeof window === 'undefined') return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) window.sessionStorage.removeItem(k);
  } catch {
    /* storage unavailable: nothing was kept */
  }
}
