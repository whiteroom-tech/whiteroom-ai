// Which agent used which key (Fleet key's "Keys and agents"). The engine's
// key_usage read gives one row per key, credential and agent over the last
// days; this reads it tolerantly and rolls it up per provider key.

import { IDENTITY_CREDENTIALS, UNBOUND_CREDENTIALS, type IdentityCredential, type UnboundCredential } from '@/lib/agent-identity';
import type { ProviderKey } from '@/lib/whiteroom/types';

/** The window Fleet key asks for, in days. */
export const KEY_USAGE_DAYS = 7;

export interface KeyUsageRow {
  /** The WhiteRoom proxy key's prefix ("sk-wr-…"); null when the call didn't come on one. */
  keyPrefix: string | null;
  /** A value this build doesn't know reads as `other`. */
  credential: IdentityCredential;
  /** Null when no agent name was found for the call: shown as "Unnamed agent", still counted. */
  agentId: string | null;
  calls: number;
  lastAt: string | null;
}

export interface KeyUsage {
  from: string | null;
  to: string | null;
  rows: KeyUsageRow[];
  /** The engine left rows out (it keeps the busiest KEY_USAGE_MAX_ROWS). */
  truncated: boolean;
}

/** The most rows the engine sends; the rest are cut (truncated). */
export const KEY_USAGE_MAX_ROWS = 500;

/** What Fleet key got from key_usage: the usage; null for an engine without it (nothing new shows); `error` when it couldn't be read just now. */
export type KeyUsageState = KeyUsage | null | 'error';

/** Without trailing dots: list_keys truncates with "...", and either side may. */
export const bareKeyPrefix = (p: string) => p.replace(/[.…]+$/, '');

/**
 * The engine's key_usage reply, or null when there is nothing to show from it:
 * an engine without the action, one that says it's unavailable, or a reply this
 * build can't read. A malformed row is left out; an unknown credential is `other`.
 */
export function parseKeyUsage(res: unknown): KeyUsage | null {
  if (!res || typeof res !== 'object') return null;
  const r = res as { from?: unknown; to?: unknown; rows?: unknown; truncated?: unknown; unavailable?: unknown };
  if (r.unavailable === true || !Array.isArray(r.rows)) return null;
  const rows = r.rows.flatMap((raw): KeyUsageRow[] => {
    const row = raw as Partial<Record<keyof KeyUsageRow, unknown>> | null;
    if (!row || typeof row !== 'object') return [];
    if (row.agentId != null && typeof row.agentId !== 'string') return [];
    if (typeof row.calls !== 'number' || !Number.isFinite(row.calls) || row.calls <= 0) return [];
    if (row.keyPrefix != null && typeof row.keyPrefix !== 'string') return [];
    const prefix = typeof row.keyPrefix === 'string' ? bareKeyPrefix(row.keyPrefix) : '';
    const credential = (IDENTITY_CREDENTIALS as readonly unknown[]).includes(row.credential) ? row.credential as IdentityCredential : 'other';
    const lastAt = typeof row.lastAt === 'string' && Number.isFinite(Date.parse(row.lastAt)) ? row.lastAt : null;
    return [{ keyPrefix: prefix || null, credential, agentId: row.agentId || null, calls: Math.round(row.calls), lastAt }];
  });
  return {
    from: typeof r.from === 'string' ? r.from : null,
    to: typeof r.to === 'string' ? r.to : null,
    rows,
    truncated: r.truncated === true,
  };
}

const time = (t: string | null | undefined) => (t ? Date.parse(t) : NaN);

/** Named agents by name, the unnamed last. */
const byAgent = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b));

/** The later of two times, either possibly missing. */
function later(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return time(b) > time(a) ? b : a;
}

/** Provider keys newest created first; an unreadable date goes last. */
export function newestFirst<K extends Pick<ProviderKey, 'createdAt'>>(keys: readonly K[]): K[] {
  const at = (k: K) => { const t = time(k.createdAt); return Number.isFinite(t) ? t : -Infinity; };
  return [...keys].sort((a, b) => at(b) - at(a));
}

export interface KeyAgentUse {
  agentId: string | null;
  calls: number;
}

export interface KeyRollup {
  /** The stored key; null for a key that's gone from the list but still shows calls. */
  key: ProviderKey | null;
  prefix: string;
  /** The one agent the key is for, if it's tied to one. */
  boundTo: string | null;
  /** Agents with calls on it, most calls first. */
  usedBy: KeyAgentUse[];
  calls: number;
  lastAt: string | null;
  /** No calls on it in the window. */
  unused: boolean;
  /** A key tied to one agent whose calls came under another agent's name (null: no name found). */
  otherAgents: (string | null)[];
}

/** The stored key a row's prefix belongs to: the longest matching prefix, either way round. */
function matchKey(prefix: string, keys: readonly ProviderKey[]): ProviderKey | null {
  let best: ProviderKey | null = null;
  let bestLen = 0;
  for (const k of keys) {
    const kp = bareKeyPrefix(k.wrKey);
    if (!kp) continue;
    if ((prefix.startsWith(kp) || kp.startsWith(prefix)) && kp.length > bestLen) { best = k; bestLen = kp.length; }
  }
  return best;
}

function addUse(list: KeyAgentUse[], agentId: string | null, calls: number) {
  const had = list.find((u) => u.agentId === agentId);
  if (had) had.calls += calls;
  else list.push({ agentId, calls });
}

/**
 * One line per provider key, newest created first, with who called on it;
 * then keys gone from the list that still show calls ("Removed key"), busiest first.
 */
export function keyRollups(keys: readonly ProviderKey[], usage: KeyUsage): KeyRollup[] {
  const stored = new Map<ProviderKey, KeyRollup>();
  for (const k of keys) {
    stored.set(k, { key: k, prefix: bareKeyPrefix(k.wrKey), boundTo: k.agentId ?? null, usedBy: [], calls: 0, lastAt: null, unused: true, otherAgents: [] });
  }
  const removed = new Map<string, KeyRollup>();
  for (const row of usage.rows) {
    if (!row.keyPrefix) continue;
    const k = matchKey(row.keyPrefix, keys);
    let roll = k ? stored.get(k)! : removed.get(row.keyPrefix);
    if (!roll) {
      roll = { key: null, prefix: row.keyPrefix, boundTo: null, usedBy: [], calls: 0, lastAt: null, unused: true, otherAgents: [] };
      removed.set(row.keyPrefix, roll);
    }
    addUse(roll.usedBy, row.agentId, row.calls);
    roll.calls += row.calls;
    roll.lastAt = later(roll.lastAt, row.lastAt);
    roll.unused = false;
    if (roll.boundTo && row.agentId !== roll.boundTo && !roll.otherAgents.includes(row.agentId)) roll.otherAgents.push(row.agentId);
  }
  const byCalls = (a: KeyAgentUse, b: KeyAgentUse) => b.calls - a.calls || byAgent(a.agentId, b.agentId);
  const all = [...stored.values(), ...removed.values()];
  for (const r of all) r.usedBy.sort(byCalls);
  return [
    ...newestFirst(keys).map((k) => stored.get(k)!),
    ...[...removed.values()].sort((a, b) => b.calls - a.calls || a.prefix.localeCompare(b.prefix)),
  ];
}

export interface SharedKeyAgent {
  agentId: string | null;
  /** How its calls came in without its own key, most calls first. */
  credentials: UnboundCredential[];
  calls: number;
  lastAt: string | null;
}

const isUnbound = (c: IdentityCredential): c is UnboundCredential => (UNBOUND_CREDENTIALS as readonly string[]).includes(c);

/** Agents with calls that didn't come on their own key (what "One key per agent" counts as unbound), most calls first. */
export function sharedKeyAgents(usage: KeyUsage): SharedKeyAgent[] {
  const by = new Map<string | null, { calls: number; lastAt: string | null; creds: Map<UnboundCredential, number> }>();
  for (const row of usage.rows) {
    if (!isUnbound(row.credential)) continue;
    const a = by.get(row.agentId) ?? { calls: 0, lastAt: null, creds: new Map() };
    a.calls += row.calls;
    a.lastAt = later(a.lastAt, row.lastAt);
    a.creds.set(row.credential, (a.creds.get(row.credential) ?? 0) + row.calls);
    by.set(row.agentId, a);
  }
  return [...by].map(([agentId, a]) => ({
    agentId,
    calls: a.calls,
    lastAt: a.lastAt,
    credentials: [...a.creds].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([c]) => c),
  })).sort((a, b) => b.calls - a.calls || byAgent(a.agentId, b.agentId));
}

export interface KeyUsageTotals {
  /** Agents with any call in the window; calls with no name found count as one. */
  agentsCalling: number;
  /** Agents with a call that didn't come on their own key. */
  onSharedKey: number;
  sharedCalls: number;
  /** The newest call. */
  lastAt: string | null;
  calls: number;
}

export function keyUsageTotals(usage: KeyUsage): KeyUsageTotals {
  const shared = sharedKeyAgents(usage);
  return {
    agentsCalling: new Set(usage.rows.map((r) => r.agentId)).size,
    onSharedKey: shared.length,
    sharedCalls: shared.reduce((s, a) => s + a.calls, 0),
    lastAt: usage.rows.reduce<string | null>((t, r) => later(t, r.lastAt), null),
    calls: usage.rows.reduce((s, r) => s + r.calls, 0),
  };
}
