'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@whiteroom/ui';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import type { OrgFleetRow, OrgMemberRow } from '@/lib/organizations';
import type { Department } from '@/lib/org-departments';
import { Panel, StatusLine, button, field, useAction, type ActionMessage } from './OrgPanels';

// Departments on the org console's People and fleets tab (department managers
// MVP §3.1): owners and admins group people and mark managers. Nothing here
// authorises anything: every action re-checks the caller under the org's lock.

type Result = { ok: boolean; error?: string };

export interface DepartmentActions {
  create: (name: string) => Promise<Result>;
  rename: (departmentId: string, name: string) => Promise<Result>;
  remove: (departmentId: string) => Promise<Result>;
  place: (userId: string, departmentId: string | null) => Promise<Result>;
  setManager: (userId: string, isManager: boolean) => Promise<Result>;
}

const nameOf = (m: Pick<OrgMemberRow, 'name' | 'email'> | undefined) => m?.name || m?.email || 'Someone';
const fleetsWord = (n: number) => `${n} ${n === 1 ? 'fleet' : 'fleets'}`;
/** "1 fleet gets", "2 fleets get". */
const fleetsGet = (n: number) => `${fleetsWord(n)} ${n === 1 ? 'gets' : 'get'}`;

/** A department's fleets: the fleets its people own (the console lists owned fleets only). */
export function departmentFleets(d: Department, fleets: readonly OrgFleetRow[]): number {
  const people = new Set(d.people.map((p) => p.userId));
  return new Set(fleets.filter((f) => people.has(f.ownerUserId)).map((f) => f.fleetId)).size;
}

/** A name as the server stores it: trimmed, inner spaces collapsed. */
const clean = (name: string) => name.trim().replace(/\s+/g, ' ');

export function DepartmentsPanel({ departments, members, fleets, actions }: {
  departments: Department[];
  members: OrgMemberRow[];
  fleets: OrgFleetRow[];
  actions: DepartmentActions;
}) {
  const { pending, message, run } = useAction();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Department | null>(null);
  const byId = new Map(members.map((m) => [m.userId, m]));

  return (
    <Panel
      title="Departments"
      subtitle="Group people so a manager can set rules for their team. A department's fleets are the fleets its people own."
      action={!adding && <button type="button" onClick={() => setAdding(true)} style={button('primary')}>Add department</button>}
    >
      {adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(() => actions.create(name), `${clean(name)} added.`, () => { setName(''); setAdding(false); });
          }}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}
        >
          <input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Claims" aria-label="Department name" style={{ ...field, flex: '1 1 220px' }} />
          <button type="submit" disabled={pending || !name.trim()} style={button('primary', pending || !name.trim())}>{pending ? 'Saving…' : 'Add'}</button>
          <button type="button" onClick={() => { setAdding(false); setName(''); }} style={button('ghost')}>Cancel</button>
        </form>
      )}

      {departments.length === 0 ? (
        <p style={{ fontSize: 'var(--fs-md)', color: 'var(--tx2)', margin: 0 }}>No departments yet. Group people so a manager can set rules for their team.</p>
      ) : (
        <div style={{ border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', borderTop: 0 }}>
          {departments.map((d) => {
            const managers = d.people.filter((p) => p.isManager).map((p) => nameOf(byId.get(p.userId)));
            const isOpen = open === d.id;
            return (
              <div key={d.id}>
                <button type="button" className="wr-orgb-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : d.id)}>
                  <span className="wr-orgb-row__name">{d.name}</span>
                  <span className="wr-orgb-row__val">
                    {d.people.length} {d.people.length === 1 ? 'person' : 'people'} · {managers.length
                      ? `Manager: ${managers.join(', ')}`
                      : <span style={{ color: 'var(--warn)' }}>No manager</span>} · {fleetsWord(departmentFleets(d, fleets))}
                  </span>
                  <span className="wr-orgb-row__chev" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                </button>
                {isOpen && (
                  <DepartmentDetail d={d} byId={byId} pending={pending} run={run} actions={actions} onDelete={() => setDeleting(d)} />
                )}
              </div>
            );
          })}
        </div>
      )}
      <StatusLine message={message} />
      <ConfirmDialog
        open={!!deleting}
        title={deleting ? `Delete ${deleting.name}?` : ''}
        body={deleting ? `${deleting.rules ? `Its rules come off its ${fleetsWord(departmentFleets(deleting, fleets))}. The org's rules stay. ` : ''}Its ${deleting.people.length} ${deleting.people.length === 1 ? 'person stays' : 'people stay'} in the org with no department.` : ''}
        confirmLabel="Delete"
        busy={pending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const d = deleting!;
          const n = d.people.length;
          run(() => actions.remove(d.id),
            n && d.rules ? `${d.name} deleted. ${n} ${n === 1 ? 'person has' : 'people have'} no department now; their ${fleetsGet(departmentFleets(d, fleets))} only the org's rules.`
              : n ? `${d.name} deleted. ${n} ${n === 1 ? 'person has' : 'people have'} no department now.` : `${d.name} deleted.`,
            () => { setDeleting(null); setOpen(null); });
        }}
      />
    </Panel>
  );
}

function DepartmentDetail({ d, byId, pending, run, actions, onDelete }: {
  d: Department;
  byId: Map<string, OrgMemberRow>;
  pending: boolean;
  run: ReturnType<typeof useAction>['run'];
  actions: DepartmentActions;
  onDelete: () => void;
}) {
  const [name, setName] = useState(d.name);
  const changed = clean(name) !== d.name;
  return (
    <div style={{ padding: '12px 18px 16px', borderTop: '1px solid var(--line)', background: 'var(--sunk)', display: 'grid', gap: 12 }}>
      <form
        onSubmit={(e) => { e.preventDefault(); run(() => actions.rename(d.id, name), `Renamed to ${clean(name)}.`); }}
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
      >
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label={`Name of ${d.name}`} style={{ ...field, flex: '1 1 220px', background: 'var(--card)' }} />
        <button type="submit" disabled={pending || !changed || !name.trim()} style={button('ghost', pending || !changed || !name.trim())}>Rename</button>
      </form>
      {d.people.length === 0 ? (
        <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)', margin: 0 }}>No one here yet. Pick {d.name} in the People list above.</p>
      ) : (
        <div>
          {d.people.map((p) => {
            const who = nameOf(byId.get(p.userId));
            return (
              <label key={p.userId} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, borderTop: '1px solid var(--line)', fontSize: 'var(--fs-md)' }}>
                <span style={{ flex: 1, minWidth: 0 }}>{who}</span>
                <span aria-hidden="true" style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Manager</span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`Manager: ${who}`}
                  checked={p.isManager}
                  disabled={pending}
                  onChange={(e) => {
                    const on = e.target.checked;
                    run(() => actions.setManager(p.userId, on), on ? `${who} now manages ${d.name}.` : `${who} no longer manages ${d.name}.`);
                  }}
                  style={{ width: 20, height: 20, accentColor: 'var(--brand)' }}
                />
              </label>
            );
          })}
        </div>
      )}
      <div>
        <button type="button" onClick={onDelete} disabled={pending} style={button('danger', pending)}>Delete department</button>
      </div>
    </div>
  );
}

/** The People table's Department column: a picker for active members; invited ones can't be placed yet. */
export function DepartmentPicker({ member, current, owned, departments, place, onMessage }: {
  member: OrgMemberRow;
  /** Their department now, and the fleets they own: worked out once for the whole table (departmentIndex). */
  current: Department | null;
  owned: number;
  departments: Department[];
  place: DepartmentActions['place'];
  /** The People card shows what happened under its table (a table cell has no room): given, the picker says nothing itself. */
  onMessage?: (message: ActionMessage) => void;
}) {
  const { pending, message, run } = useAction();
  const report = useRef(onMessage);
  useEffect(() => { report.current = onMessage; });
  // Only a new outcome is passed up, so one picker's quiet doesn't wipe another's message.
  useEffect(() => { if (message) report.current?.(message); }, [message]);
  // Shown at once, so the picker doesn't snap back while the move saves; put back if it's refused.
  // Once the page reloads with a new department, that one shows, and the message stays.
  const now = current?.id ?? '';
  const [picked, setPicked] = useState({ of: now, value: now });
  const value = picked.of === now ? picked.value : now;
  const setValue = (v: string) => setPicked({ of: now, value: v });
  if (member.status !== 'active') return <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Once they join</span>;
  const who = nameOf(member);
  return (
    <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
      <span className="wr-select" style={{ height: 32 }}>
      <select
        aria-label={`Department for ${who}`}
        value={value}
        disabled={pending}
        onChange={(e) => {
          const to = departments.find((d) => d.id === e.target.value) ?? null;
          const managed = current?.people.find((p) => p.userId === member.userId)?.isManager ? ` ${who} no longer manages ${current!.name}.` : '';
          // A department's rules reach the fleets only when one of the two sets any.
          const what = (to?.rules ?? 0) + (current?.rules ?? 0) > 0
            ? `${who}'s ${fleetsGet(owned)} ${to ? `${to.name} rules` : "only the org's rules"} now.`
            : to ? `${who} is in ${to.name} now.` : `${who} has no department now.`;
          setValue(to?.id ?? '');
          run(async () => {
            const res = await place(member.userId, to?.id ?? null);
            if (!res.ok) setValue(current?.id ?? '');
            return res;
          }, `${what}${managed}`);
        }}
      >
        <option value="">No department</option>
        {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      <Icon name="chevronDown" size={10} strokeWidth={2.5} />
      </span>
      {!onMessage && <StatusLine message={message} />}
    </div>
  );
}

/** Each member's department and owned-fleet count, built once per render of the table, not per row. */
export function departmentIndex(departments: readonly Department[], fleets: readonly OrgFleetRow[]) {
  const dept = new Map<string, Department>();
  for (const d of departments) for (const p of d.people) dept.set(p.userId, d);
  const owned = new Map<string, Set<string>>();
  for (const f of fleets) owned.set(f.ownerUserId, (owned.get(f.ownerUserId) ?? new Set()).add(f.fleetId));
  return { departmentOf: (userId: string) => dept.get(userId) ?? null, ownedBy: (userId: string) => owned.get(userId)?.size ?? 0 };
}
