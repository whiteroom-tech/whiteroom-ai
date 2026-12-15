'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button, Hint, Icon, Tag } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import { leaveOrg } from '@/lib/organization-actions';
import type { OrgAuditEntry, OrgFleetRow, OrgMemberRow } from '@/lib/organizations';
import { fmtCost, fmtCount, fmtDay, fmtTime, fmtTokens, plural } from '@/lib/format';
import { useViewerZone } from '@/hooks/useViewerZone';
import { AUDIT_FILTERS, StatusLine, ago, describeAudit, uniqueFleets, useAction, type AuditFilter } from './OrgPanels';
import css from './rows.module.css';

// The org console's closed rows under the People card (People and fleets
// restyle, Phase 2): Fleets, Membership activity and Leave. Same data, words
// and actions as the cards they replace (OrgPanels.tsx, which the admin
// panel's organization page still uses).

/** Each member's name, else their email, by user id and by email: fleets and the log name people, not addresses. */
function namesOf(members: readonly OrgMemberRow[]) {
  const byId = new Map(members.map((m) => [m.userId, m]));
  const byEmail = new Map(members.filter((m) => m.email).map((m) => [m.email!.toLowerCase(), m]));
  return {
    owner: (f: OrgFleetRow) => byId.get(f.ownerUserId)?.name || f.ownerEmail || f.ownerUserId,
    email: (email: string) => byEmail.get(email.toLowerCase())?.name || email,
  };
}

/** A status's dot: working green, paused or resting amber, anything else (a handover) neutral. */
const DOT = (s: string) => (s === 'working' ? 'var(--ok)' : s === 'paused' || s === 'resting' ? 'var(--warn)' : 'var(--chart-neutral)');
/** Working first, then paused and resting, then the rest in the engine's order. */
const RANK = (s: string) => (s === 'working' ? 0 : s === 'paused' || s === 'resting' ? 1 : 2);

/** Every status but idle, each a dot and a word ("2 handover out"); "All idle" when a fleet's agents are all idle. */
function ActiveNow({ f }: { f: OrgFleetRow }) {
  const by = f.byStatus ?? {};
  const busy = Object.keys(by).filter((s) => s !== 'idle' && by[s] > 0).sort((a, b) => RANK(a) - RANK(b));
  if (busy.length === 0) return <span className={css.mute}>{(f.agentCount ?? 0) > 0 || Object.keys(by).length ? 'All idle' : '—'}</span>;
  return (
    <span className={css.active}>
      {busy.map((s) => (
        <span key={s} className={css.sw}><i aria-hidden="true" style={{ background: DOT(s) }} />{by[s]} {s.replace(/_/g, ' ')}</span>
      ))}
    </span>
  );
}

const FLEETS_DOWN_HINT = 'Live state is unavailable right now — the engine could not be reached. Fleet ownership below is still current.';

/** Fleets: one closed row ("6 fleets · 43 agents · 12.4K calls last 7 days"); the table and the people filter inside. */
export function FleetsRow({ fleets, members, windowDays, fleetHref, defaultOpen = false }: {
  fleets: OrgFleetRow[];
  members: OrgMemberRow[];
  /** Null when the engine couldn't be reached: ownership only. */
  windowDays: number | null;
  /** Each fleet id links here (Overview filtered to it). */
  fleetHref: (fleetId: string) => string;
  /** A department's manager: the row starts open, as it is their main list. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [picked, setOwner] = useState('');
  // Last seen is relative to now: it waits for the client (null while server-rendering), so hydration matches.
  const zone = useViewerZone();
  const names = namesOf(members);
  const owners = [...new Map(fleets.map((f) => [f.ownerUserId, names.owner(f)]))].sort((a, b) => a[1].localeCompare(b[1]));
  // A pick whose owner no longer has a fleet (after a refresh) falls back to everyone, never an empty table.
  const owner = owners.some(([id]) => id === picked) ? picked : '';
  const shown = owner ? fleets.filter((f) => f.ownerUserId === owner) : fleets;
  const count = new Set(fleets.map((f) => f.fleetId)).size;
  const down = windowDays === null;
  const agents = uniqueFleets(fleets).reduce((n, f) => n + (f.agentCount ?? 0), 0);
  const calls = uniqueFleets(fleets).reduce((n, f) => n + (f.spend?.calls ?? 0), 0);
  const summary = count === 0 ? 'No member has a fleet yet.'
    : down ? `${count} ${plural(count, 'fleet')} · usage couldn’t load, ownership is current`
    : `${count} ${plural(count, 'fleet')} · ${fmtCount(agents)} ${plural(agents, 'agent')} · ${fmtTokens(calls)} ${plural(calls, 'call')} last ${windowDays} days`;

  const filter = open && owners.length > 1 ? (
    <span className="wr-select">
      <select aria-label="Filter by person" value={owner} onChange={(e) => setOwner(e.target.value)}>
        <option value="">All people</option>
        {owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <Icon name="chevronDown" size={10} strokeWidth={2.5} />
    </span>
  ) : null;

  return (
    <Disclosure id="org-fleets" title="Fleets" summary={summary} tone={down && count > 0 ? 'warn' : undefined}
      open={open} onToggle={() => setOpen((v) => !v)} flush={count > 0}
      actions={<><Hint text={down ? FLEETS_DOWN_HINT : `Fleets owned by active members. Calls and spend cover the last ${windowDays} days.`} />{filter}</>}>
      {count === 0 ? (
        <p className={css.empty}>No member has a fleet yet.</p>
      ) : (
        <div role="table" aria-label="Fleets" className={`wr-table ${css.fleets}`}>
          <div className="wr-table__scroll">
            <div role="rowgroup">
              <div role="row" className="wr-table__row wr-table__row--head">
                <span role="columnheader">Fleet</span>
                <span role="columnheader">Owner</span>
                <span role="columnheader" className="is-right">Agents</span>
                <span role="columnheader">Active now</span>
                <span role="columnheader" className="is-right">{down ? 'Spend' : `Spend, ${windowDays} days`}</span>
                <span role="columnheader">Last seen</span>
              </div>
            </div>
            <div role="rowgroup">
              {shown.map((f) => {
                const about = [f.fleetId, f.label, f.entitlement ? `up to ${fmtCount(f.entitlement.maxAgents)} agents` : null].filter(Boolean).join(' · ');
                return (
                  <div role="row" key={`${f.ownerUserId}:${f.fleetId}`} className="wr-table__row">
                    <span role="cell"><Link href={fleetHref(f.fleetId)} className={css.fleetId} title={about}>{f.fleetId}</Link></span>
                    <span role="cell" className={css.sub} title={f.ownerEmail ?? undefined}>{names.owner(f)}</span>
                    {f.exists ? (
                      <>
                        <span role="cell" className="is-right is-num">{fmtCount(f.agentCount ?? 0)}</span>
                        <span role="cell" className={css.wrap}><ActiveNow f={f} /></span>
                        <span role="cell" className="is-right is-num">{fmtCost(f.spend?.costMicros ?? 0)}</span>
                        <span role="cell" className={css.mute}>{zone === null ? '' : ago(f.lastHeartbeat)}</span>
                      </>
                    ) : (
                      <span role="cell" aria-colspan={4} className={`${css.mute} ${css.span4}`}>
                        {down ? 'Usage unavailable' : 'No activity recorded on the engine yet'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </Disclosure>
  );
}

const ACTIVITY_HINT = (departments: boolean) =>
  `Membership changes only: who joined, left, was invited or changed role${departments ? ' or department' : ''}, newest first. What agents did stays in each fleet’s own audit log.`;

/** "Dec 14, 9:05 pm". */
const when = (iso: string) => [fmtDay(iso), fmtTime(iso)].filter(Boolean).join(', ');

/** Membership activity: a closed row that says the newest entry; filter chips and the log inside. */
export function ActivityRow({ audit, members }: { audit: OrgAuditEntry[]; members: OrgMemberRow[] }) {
  const [open, setOpen] = useState(false);
  const [picked, setFilter] = useState<AuditFilter>('all');
  const names = namesOf(members);
  // Only an org that uses departments sees them named here.
  const departments = audit.some((e) => e.action.startsWith('department.'));
  const chips = (Object.keys(AUDIT_FILTERS) as AuditFilter[]).filter((k) => k !== 'departments' || departments);
  // A pick whose chip is gone (after a refresh) falls back to All.
  const filter = chips.includes(picked) ? picked : 'all';
  const actions: readonly string[] | null = AUDIT_FILTERS[filter].actions;
  const shown = actions ? audit.filter((e) => actions.includes(e.action)) : audit;
  // Dates wait for the viewer's zone (null while server-rendering), so hydration matches.
  const zone = useViewerZone();
  const latest = audit[0] ? describeAudit(audit[0], names.email) : null;
  const summary = latest
    ? `Latest: ${[[latest.actor, latest.verb, latest.target, latest.dept].filter(Boolean).join(' '), zone === null ? '' : fmtDay(audit[0].createdAt)].filter(Boolean).join(' · ')}`
    : 'Nothing yet.';

  return (
    <Disclosure id="org-activity" title="Membership activity" summary={summary} open={open} onToggle={() => setOpen((v) => !v)} flush
      actions={<Hint text={ACTIVITY_HINT(departments)} />}>
      <div className={css.acthead}>
        <div className="wr-org-chips" role="group" aria-label="Show">
          {chips.map((k) => (
            <button key={k} type="button" className="wr-org-chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>{AUDIT_FILTERS[k].label}</button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className={css.empty}>{audit.length === 0 ? 'Nothing yet.' : 'Nothing of this kind in the latest 30.'}</p>
      ) : shown.map((e) => {
        const d = describeAudit(e, names.email);
        return (
          <div key={e.id} className={css.entry}>
            <time dateTime={e.createdAt}>{zone === null ? null : when(e.createdAt)}</time>
            <div>
              <b>{d.actor}</b>{d.staff && <> <Tag tone="ho">WhiteRoom support</Tag></>} <span>{d.verb}</span>
              {d.target && <> <b>{d.target}</b></>}{d.dept && <> <b>{d.dept}</b></>}
            </div>
          </div>
        );
      })}
    </Disclosure>
  );
}

/** Leave organization: one row with no body, and Leave asks in a dialog. */
export function LeaveRow() {
  const { pending, message, run } = useAction();
  const [asking, setAsking] = useState(false);
  return (
    <section className="wr-panel">
      <div className={css.leaveHead}>
        <h2><span>Leave organization</span><span className={css.leaveSum}>Your fleets stay yours and keep running.</span></h2>
        {/* Never disabled, so the keyboard can come back to it from the dialog; a press while leaving does nothing. */}
        <Button variant="danger" className="wr-btn--outline-bad" aria-disabled={pending || undefined} onClick={() => { if (!pending) setAsking(true); }}>Leave</Button>
      </div>
      {message && <div className={css.leaveFoot}><StatusLine message={message} /></div>}
      {/* Kept mounted and toggled: closing it (Cancel, or Leave while it saves) puts the keyboard back on the Leave button. */}
      <ConfirmDialog
        open={asking}
        title="Leave this organization?"
        body="Your fleets stay yours and keep running. The organization stops seeing them."
        confirmLabel="Leave"
        busy={pending}
        onCancel={() => setAsking(false)}
        onConfirm={() => { setAsking(false); run(leaveOrg, 'You left the organization.'); }}
      />
    </section>
  );
}
