'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Button, Hint, Icon, Tag } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import { leaveOrg } from '@/lib/organization-actions';
import type { OrgAuditEntry, OrgFleetRow, OrgMemberRow } from '@/lib/organizations';
import { fmtCost, fmtCount, fmtDay, fmtTime, plural } from '@/lib/format';
import { useViewerZone } from '@/hooks/useViewerZone';
import { AUDIT_FILTERS, StatusLine, ago, describeAudit, useAction, type AuditFilter } from './OrgPanels';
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

const busyOf = (f: OrgFleetRow) => {
  const by = f.byStatus ?? {};
  return Object.keys(by).filter((s) => s !== 'idle' && by[s] > 0).sort((a, b) => RANK(a) - RANK(b));
};

/** The busy statuses, each a dot and a word ("2 handover out"). */
function ActiveNow({ f, busy }: { f: OrgFleetRow; busy: string[] }) {
  const by = f.byStatus ?? {};
  return (
    <span className={css.active}>
      {busy.map((s) => (
        <span key={s} className={css.sw}><i aria-hidden="true" style={{ background: DOT(s) }} />{by[s]} {s.replace(/_/g, ' ')}</span>
      ))}
    </span>
  );
}

/** A heartbeat this recent means the agents' statuses are live; older, the fleet shows when it was last seen. */
const LIVE_MS = 15 * 60_000;

/**
 * Status: any agent not idle is shown whatever the heartbeat's age (the
 * heartbeat is stamped only when a watch starts or a task ends, so a paused or
 * long-running fleet's is old). All idle: "All idle" if seen in the last 15
 * minutes, else when it was last seen; that part waits for the client to know now.
 */
function FleetStatus({ f, now }: { f: OrgFleetRow; now: number | null }) {
  const busy = busyOf(f);
  if (busy.length > 0) return <ActiveNow f={f} busy={busy} />;
  if (now === null) return null;
  const seen = f.lastHeartbeat ? new Date(f.lastHeartbeat).getTime() : NaN;
  if (Number.isFinite(seen) && now - seen <= LIVE_MS) return <span className={css.mute}>All idle</span>;
  return <span className={css.mute}>{Number.isFinite(seen) ? `Last seen ${ago(f.lastHeartbeat)}` : 'Never seen'}</span>;
}

const FLEETS_DOWN_HINT = 'Live state is unavailable right now — the engine could not be reached. Fleet ownership below is still current.';

/** Fleets: one closed row ("6 fleets"; the tiles above carry the totals); the table and the people filter inside. */
export function FleetsRow({ fleets, members, windowDays, fleetHref }: {
  fleets: OrgFleetRow[];
  members: OrgMemberRow[];
  /** Null when the engine couldn't be reached: ownership only. */
  windowDays: number | null;
  /** Each fleet id links here (Overview filtered to it). */
  fleetHref: (fleetId: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setOwner] = useState('');
  // Status is relative to now: it waits for the client (the zone is null while server-rendering), so hydration matches.
  const zone = useViewerZone();
  const now = zone === null ? null : Date.now();
  const names = namesOf(members);
  const owners = [...new Map(fleets.map((f) => [f.ownerUserId, names.owner(f)]))].sort((a, b) => a[1].localeCompare(b[1]));
  // A pick whose owner no longer has a fleet (after a refresh) falls back to everyone, never an empty table.
  const owner = owners.some(([id]) => id === picked) ? picked : '';
  const shown = owner ? fleets.filter((f) => f.ownerUserId === owner) : fleets;
  const count = new Set(fleets.map((f) => f.fleetId)).size;
  const down = windowDays === null;
  const summary = count === 0 ? 'No member has a fleet yet.'
    : down ? `${count} ${plural(count, 'fleet')} · usage couldn’t load, ownership is current`
    : `${count} ${plural(count, 'fleet')}`;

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
      actions={<><Hint text={down ? FLEETS_DOWN_HINT : `Fleets owned by active members. Spend covers the last ${windowDays} days.`} />{filter}</>}>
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
                <span role="columnheader">Status</span>
                <span role="columnheader" className="is-right">{down ? 'Spend' : `Spend, ${windowDays} days`}</span>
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
                        <span role="cell" className={css.wrap}><FleetStatus f={f} now={now} /></span>
                        <span role="cell" className="is-right is-num">{fmtCost(f.spend?.costMicros ?? 0)}</span>
                      </>
                    ) : (
                      <span role="cell" aria-colspan={3} className={`${css.mute} ${css.span3}`}>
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

/** How many log entries show before "Show all". */
const FIRST = 10;

/** Membership activity: a closed row that says when the last change was; filter chips and the log (latest 10, then Show all) inside. */
export function ActivityRow({ audit, members }: { audit: OrgAuditEntry[]; members: OrgMemberRow[] }) {
  const [open, setOpen] = useState(false);
  const [picked, setFilter] = useState<AuditFilter>('all');
  const [all, setAll] = useState(false);
  const firstHidden = useRef<HTMLDivElement>(null);
  // Show all moves the keyboard to the first entry it revealed (the button itself goes away).
  useEffect(() => { if (all) firstHidden.current?.focus(); }, [all]);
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
  const day = audit[0] && zone !== null ? fmtDay(audit[0].createdAt) : '';
  const summary = audit.length === 0 ? 'Nothing yet.' : day ? `Last change ${day}` : 'Last change';
  const listed = all ? shown : shown.slice(0, FIRST);

  return (
    <Disclosure id="org-activity" title="Membership activity" summary={summary} open={open} onToggle={() => setOpen((v) => !v)} flush
      actions={<Hint text={ACTIVITY_HINT(departments)} />}>
      <div className={css.acthead}>
        <div className="wr-org-chips" role="group" aria-label="Show">
          {chips.map((k) => (
            <button key={k} type="button" className="wr-org-chip" aria-pressed={filter === k} onClick={() => { setFilter(k); setAll(false); }}>{AUDIT_FILTERS[k].label}</button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className={css.empty}>{audit.length === 0 ? 'Nothing yet.' : 'Nothing of this kind in the latest 30.'}</p>
      ) : listed.map((e, i) => {
        const d = describeAudit(e, names.email);
        return (
          <div key={e.id} className={css.entry} ref={i === FIRST ? firstHidden : undefined} tabIndex={i === FIRST ? -1 : undefined}>
            <time dateTime={e.createdAt}>{zone === null ? null : when(e.createdAt)}</time>
            <div>
              <b>{d.actor}</b>{d.staff && <> <Tag tone="ho">WhiteRoom support</Tag></>} <span>{d.verb}</span>
              {d.target && <> <b>{d.target}</b></>}{d.dept && <> <b>{d.dept}</b></>}
            </div>
          </div>
        );
      })}
      {!all && shown.length > FIRST && (
        <div className={css.more}><Button variant="ghost" size={28} onClick={() => setAll(true)}>Show all ({shown.length})</Button></div>
      )}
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
