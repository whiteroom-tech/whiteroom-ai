'use client';

// Which agent uses which key (Fleet key): tiles, "Keys and agents", and the
// closed row of agents calling without their own key. One read of the
// engine's key_usage on page load; an engine without it shows none of this.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, DataTable, Skeleton, StatCard, Tag, type Column } from '@whiteroom/ui';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { agentNamesGet, keyUsage, type FleetAuth } from '@/lib/whiteroom/client';
import { agentDisplay, credentialWords } from '@/lib/agent-identity';
import { KEY_USAGE_DAYS, KEY_USAGE_MAX_ROWS, keyRollups, keyUsageTotals, sharedKeyAgents, type KeyRollup, type KeyUsage, type KeyUsageState, type SharedKeyAgent } from '@/lib/key-usage';
import { PROVIDER_LABELS } from '@/lib/provider-key-form';
import { fmtCount, fmtDay, fmtWhen, plural, timeAgo } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import type { ProviderKey } from '@/lib/whiteroom/types';
import css from './key-usage.module.css';

type Names = Readonly<Record<string, string>> | null;

/**
 * What the preview and tests pass instead of reading: `usage: null` is an engine without key_usage,
 * `error` a failed read, undefined a read still on its way. `now` keeps the preview's times fixed.
 */
export interface KeyUsagePreview {
  usage: KeyUsageState | undefined;
  names?: Record<string, string>;
  now?: number;
}

export interface KeyUsageRead {
  /** Undefined while loading, null when there's nothing to show (no key_usage, refused, signed out), `error` when the read failed. */
  usage: KeyUsageState | undefined;
  names: Names;
  /** Asks again after a failed read. */
  retry: () => void;
  /** A retry is on its way (the failed read stays shown until it answers). */
  retrying: boolean;
}

/**
 * One key_usage read, made only once `enabled` (the page will show what it reads: it has
 * provider keys), and again only when Retry asks. An answer that comes after the read was
 * dropped (keys gone meanwhile) isn't used; the read is asked again when they're back.
 */
export function useKeyUsage(fleetId: string, enabled: boolean, preview?: KeyUsagePreview): KeyUsageRead {
  // The page's fleet doesn't change while it's open, so nothing here resets on it.
  const auth = useMemo<FleetAuth>(() => ({ fleetId }), [fleetId]);
  const [usage, setUsage] = useState<KeyUsageState | undefined>(preview ? preview.usage : undefined);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    if (preview || !enabled || (usage !== undefined && !retrying)) return;
    let live = true;
    // A refusal that throws (a sign-in that ran out, 401) shows nothing new, like the page's other reads.
    const land = (u: KeyUsageState) => { if (live) { setUsage(u); setRetrying(false); } };
    keyUsage(auth, KEY_USAGE_DAYS).then(land, () => land(null));
    return () => { live = false; };
  }, [auth, preview, enabled, usage, retrying]);

  // Names for the answer shown, when it has agents to name; a failed lookup is no names (ids show).
  const [named, setNamed] = useState<{ for: KeyUsageState | undefined; names: Names }>({ for: preview?.usage, names: preview?.names ?? null });
  useEffect(() => {
    if (preview || !usage || usage === 'error' || named.for === usage || !usage.rows.some((r) => r.agentId)) return;
    let live = true;
    agentNamesGet(fleetId).catch(() => null).then((names) => { if (live) setNamed({ for: usage, names }); });
    return () => { live = false; };
  }, [fleetId, preview, usage, named.for]);

  const retry = useCallback(() => setRetrying(true), []);
  return { usage, names: named.for === usage ? named.names : null, retry, retrying };
}

/** The tile row's place while key usage loads, the same size, so what's under it doesn't move when it arrives. */
export function KeyUsageTilesLoading() {
  // Each placeholder sits on a no-break space, so it takes the real line's height. On a phone a time runs to two lines.
  const tile = (label: string, longValue = false) => (
    <StatCard variant="card" label={label} value={<span className={`${css.skel}${longValue ? ` ${css.skelTime}` : ''}`}>{'\u00a0'}<Skeleton width={56} height={28} /></span>} sub={<span className={`${css.skel} ${css.skelSub}`}>{'\u00a0'}<Skeleton width="60%" height={12} /></span>} />
  );
  return (
    <div className={`wr-home-strip ${css.tiles}`} role="status" aria-label="Loading key usage">
      {tile('Keys')}{tile('Agents calling')}{tile('On a shared key')}{tile('Last call', true)}
    </div>
  );
}

const WINDOW = `in ${KEY_USAGE_DAYS} days`;
/** What was counted when the engine cut its rows (truncated). */
const BUSIEST = `the ${KEY_USAGE_MAX_ROWS} busiest key–agent pairs`;
/** Calls with no agent name found. */
export const UNNAMED_AGENT = 'Unnamed agent';
const agentName = (id: string | null, names: Names) => (id === null ? UNNAMED_AGENT : agentDisplay(id, names).name ?? id);

/** "Anthropic …4f2c", or "Removed key sk-wr-ab12…" for one gone from the list. */
export function keyLabel(r: KeyRollup): string {
  if (!r.key) return `Removed key ${r.prefix}…`;
  return `${PROVIDER_LABELS[r.key.provider] ?? r.key.provider} …${r.key.keyHint}`;
}

/** "claims-intake 412 · triage 3", or "None". */
export function usedByLine(r: KeyRollup, names: Names): string {
  return r.usedBy.length ? r.usedBy.map((u) => `${agentName(u.agentId, names)} ${fmtCount(u.calls)}`).join(' · ') : 'None';
}

/** The closed row's line: "2 agents · 57 calls in 7 days", or "None in 7 days". */
export function sharedNote(agents: SharedKeyAgent[], cut = false): string {
  if (agents.length === 0) return cut ? `None in ${BUSIEST}` : `None ${WINDOW}`;
  const calls = agents.reduce((s, a) => s + a.calls, 0);
  return `${fmtCount(agents.length, cut)} ${plural(agents.length, 'agent', 'agents', cut)} · ${fmtCount(calls, cut)} ${plural(calls, 'call', 'calls', cut)} ${WINDOW}`;
}

/** Tile captions, in sentence case like the dashboard's other stat cards. */
const IN_WINDOW = `In ${KEY_USAGE_DAYS} days`;
const OF_BUSIEST = `Of ${BUSIEST}`;

/** The tile row at the top of the page. */
export function KeyUsageTiles({ keys, usage, now = Date.now() }: { keys: ProviderKey[]; usage: KeyUsage; now?: number }) {
  const t = keyUsageTotals(usage);
  const bound = keys.filter((k) => k.agentId).length;
  // Cut rows (truncated): counts are lower bounds ("12+"), and nothing is said about every agent.
  const cut = usage.truncated;
  const quiet = t.calls === 0;
  return (
    <div className={`wr-home-strip ${css.tiles}`}>
      <StatCard variant="card" label="Keys" value={fmtCount(keys.length)} sub={bound ? `${bound} tied to one agent` : 'None tied to one agent'} />
      <StatCard variant="card" label="Agents calling" value={fmtCount(t.agentsCalling, cut)} sub={IN_WINDOW} />
      <StatCard variant="card" label="On a shared key" value={quiet ? '—' : <span className={t.onSharedKey ? css.warn : undefined}>{fmtCount(t.onSharedKey, cut)}</span>}
        sub={quiet ? `No calls ${WINDOW}` : t.onSharedKey ? 'Without their own key' : cut ? OF_BUSIEST : 'Every agent has its own key'} />
      <StatCard variant="card" label="Last call" value={t.lastAt ? fmtWhen(t.lastAt, now) : 'None'} sub={t.lastAt ? (cut ? OF_BUSIEST : timeAgo(t.lastAt, now)) : IN_WINDOW} />
    </div>
  );
}

/** "Keys and agents": one row per provider key, newest created first, with who used it. A failed read says so here only. */
export function KeysAndAgentsCard({ keys, usage, names, now = Date.now(), onRetry, retrying = false }: {
  keys: ProviderKey[]; usage: KeyUsage | 'error'; names: Names; now?: number;
  /** After a failed read: asks again. */
  onRetry: () => void;
  retrying?: boolean;
}) {
  const rows = usage === 'error' ? [] : keyRollups(keys, usage);
  // With rows cut (truncated), a key without calls here may still have had some: it isn't called unused.
  const cut = usage !== 'error' && usage.truncated;
  const unused = (r: KeyRollup) => r.calls === 0 && !cut;
  const columns: Column<KeyRollup>[] = [
    {
      key: 'key', header: 'Key', width: 'minmax(190px, 1.1fr)',
      render: (r) => (
        <span className={css.keyCell}>
          <span className={css.keyName}>{keyLabel(r)}</span>
          {r.key && <span className={css.quiet}>Created {fmtDay(r.key.createdAt, now)}</span>}
          {(unused(r) || r.otherAgents.length > 0) && (
            <span className={css.tags}>
              {unused(r) && <Tag>Not used {WINDOW}</Tag>}
              {r.otherAgents.length > 0 && <Tag tone="warn">Used by other agents</Tag>}
            </span>
          )}
        </span>
      ),
    },
    { key: 'tied', header: 'Tied to', width: 'minmax(120px, 0.8fr)', render: (r) => (r.key ? (r.boundTo ? agentName(r.boundTo, names) : 'Any agent') : '—') },
    { key: 'used', header: `Used by ${WINDOW}`, width: 'minmax(180px, 1.4fr)', render: (r) => <span className={r.usedBy.length ? undefined : css.quiet}>{usedByLine(r, names)}</span> },
    { key: 'last', header: 'Last used', width: 'minmax(110px, 0.6fr)', render: (r) => (r.lastAt ? timeAgo(r.lastAt, now) : <span className={css.quiet}>—</span>) },
  ];
  return (
    <SettingsCard id="keys-agents" anchor title="Keys and agents" sub="Which of your agents called on each provider key.">
      {usage === 'error' ? (
        <div className={css.retry}>
          <p className={css.line}>Couldn’t load key usage.</p>
          <Button size={28} onClick={onRetry} busy={retrying} busyLabel="Retrying…">Retry</Button>
        </div>
      ) : usage.rows.length === 0 ? (
        <p className={css.line}>No calls {WINDOW}.</p>
      ) : (
        <div className={css.stack}>
          <DataTable caption="Keys and agents" columns={columns} rows={rows} rowKey={(r) => (r.key ? `${r.key.wrKey}-${r.key.createdAt}` : `removed-${r.prefix}`)} rowHeight={64} />
          {cut && <p className={css.line}>Counted from {BUSIEST} only.</p>}
        </div>
      )}
    </SettingsCard>
  );
}

/** "Agents without their own key": a closed row that opens when one shows up. */
export function SharedKeyAgentsCard({ usage, names, now = Date.now() }: { usage: KeyUsage; names: Names; now?: number }) {
  const agents = sharedKeyAgents(usage);
  const columns: Column<SharedKeyAgent>[] = [
    { key: 'agent', header: 'Agent', width: 'minmax(140px, 1fr)', render: (a) => agentName(a.agentId, names) },
    { key: 'how', header: 'How it called', width: 'minmax(160px, 1.2fr)', render: (a) => a.credentials.map(credentialWords).join(', ') },
    { key: 'calls', header: 'Calls', width: '80px', numeric: true, render: (a) => fmtCount(a.calls) },
    { key: 'last', header: 'Last call', width: 'minmax(110px, 0.6fr)', render: (a) => (a.lastAt ? timeAgo(a.lastAt, now) : '—') },
  ];
  return (
    <SettingsCard id="shared-key-agents" anchor title="Agents without their own key" sub="Give each its own provider key, tied to that agent."
      row={{ note: sharedNote(agents, usage.truncated), warn: agents.length > 0, attention: agents.length > 0 }}>
      <div className={css.stack}>
        {agents.length > 0
          ? <DataTable caption="Agents without their own key" columns={columns} rows={agents} rowKey={(a) => a.agentId ?? ''} />
          : <p className={css.line}>{usage.truncated ? `None in ${BUSIEST}.` : `Every agent called on its own key ${WINDOW}.`}</p>}
        <p className={css.line}>To require it, turn on <a href={`${ROUTES.controls}#ctl-set-key`} className="wr-link">One key per agent</a> in Controls.</p>
      </div>
    </SettingsCard>
  );
}
