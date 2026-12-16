'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Hint, Toggle } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import type { OrgFleetRow, OrgMemberRow } from '@/lib/organizations';
import type { Department } from '@/lib/org-departments';
import { SelectChevron, StatusLine, useAction, type ActionMessage } from './OrgPanels';
import css from './rows.module.css';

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

const HINT = "Group people so a manager can set rules for their team. A department's fleets are the fleets its people own.";

/** Departments: one closed row ("2 departments"), a row per department inside; each says whether it has a manager. */
export function DepartmentsPanel({ departments, members, fleets, actions }: {
  departments: Department[];
  members: OrgMemberRow[];
  fleets: OrgFleetRow[];
  actions: DepartmentActions;
}) {
  const { pending, message, run } = useAction();
  // Opens by itself while a department has no manager (the collapsed view's attention trigger); by hand wins.
  const unmanaged = departments.filter((d) => !d.people.some((p) => p.isManager)).length;
  const [chosen, setChosen] = useState<boolean | null>(null);
  const shown = chosen ?? unmanaged > 0;
  const setShown = (v: boolean) => setChosen(v);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Department | null>(null);
  const byId = new Map(members.map((m) => [m.userId, m]));
  // The line only counts them: "No manager" is said on the department's own row, which this opens to.
  const summary = departments.length === 0 ? 'No departments yet.' : `${departments.length} ${departments.length === 1 ? 'department' : 'departments'}`;

  return (
    <Disclosure
      id="org-departments"
      title="Departments"
      summary={summary}
      open={shown}
      onToggle={() => setShown(!shown)}
      flush
      actions={<>
        <Hint text={HINT} />
        {!adding && <Button onClick={() => { setAdding(true); setShown(true); }}>Add department</Button>}
      </>}
    >
      {adding && (
        <form
          className={css.addForm}
          aria-label="Add a department"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => actions.create(name), `${clean(name)} added.`, () => { setName(''); setAdding(false); });
          }}
        >
          <input className="wr-input" autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Claims" aria-label="Department name" />
          <Button type="submit" variant="primary" disabled={!name.trim()} busy={pending} busyLabel="Saving…">Add</Button>
          <Button variant="ghost" onClick={() => { setAdding(false); setName(''); }}>Cancel</Button>
        </form>
      )}

      {departments.length === 0 ? (
        <p className={`${css.empty} ${css.pad}`}>No departments yet. Group people so a manager can set rules for their team.</p>
      ) : (
        <div className={css.depts}>
          {departments.map((d) => {
            const managers = d.people.filter((p) => p.isManager).map((p) => nameOf(byId.get(p.userId)));
            const isOpen = open === d.id;
            return (
              <div key={d.id}>
                <button type="button" className={css.subrow} aria-expanded={isOpen} aria-controls={isOpen ? `org-dept-${d.id}` : undefined} onClick={() => setOpen(isOpen ? null : d.id)}>
                  <span className={css.chev} aria-hidden="true">›</span>
                  <span className={css.subName}>{d.name}</span>
                  <span className={css.subSum}>
                    {d.people.length} {d.people.length === 1 ? 'person' : 'people'} · {managers.length
                      ? `Manager: ${managers.join(', ')}`
                      : <span className={css.warn}>No manager</span>} · {fleetsWord(departmentFleets(d, fleets))}
                  </span>
                </button>
                {isOpen && (
                  <DepartmentDetail d={d} byId={byId} pending={pending} run={run} actions={actions} onDelete={() => setDeleting(d)} />
                )}
              </div>
            );
          })}
        </div>
      )}
      {message && <div className={css.foot}><StatusLine message={message} /></div>}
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
    </Disclosure>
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
  // Rename sits behind a button; closing the form (Save, Cancel or Escape) puts the keyboard back on it.
  const [renaming, setRenaming] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);
  useEffect(() => {
    if (!renaming && closed.current) { closed.current = false; renameButton.current?.focus(); }
  }, [renaming]);
  const stop = () => { closed.current = true; setRenaming(false); setName(d.name); };
  const changed = clean(name) !== d.name;
  return (
    <div id={`org-dept-${d.id}`} className={css.dept}>
      {renaming && (
        <form
          className={css.nameForm}
          aria-label={`Rename ${d.name}`}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); stop(); } }}
          onSubmit={(e) => { e.preventDefault(); const next = clean(name); run(() => actions.rename(d.id, name), `Renamed to ${next}.`, () => { setName(next); closed.current = true; setRenaming(false); }); }}
        >
          <input className="wr-input" autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label={`New name for ${d.name}`} />
          <Button type="submit" variant="primary" disabled={pending || !changed || !name.trim()}>Save</Button>
          <Button variant="ghost" onClick={stop}>Cancel</Button>
        </form>
      )}
      {d.people.length === 0 ? (
        <p className={css.deptNote}>No one here yet. Pick {d.name} in the People list above.</p>
      ) : d.people.map((p) => {
        const who = nameOf(byId.get(p.userId));
        return (
          <div key={p.userId} className={css.person}>
            <span>{who}</span>
            <span aria-hidden="true">Manager</span>
            <Toggle
              label={`Manager: ${who}`}
              checked={p.isManager}
              disabled={pending}
              onChange={(on) => run(() => actions.setManager(p.userId, on), on ? `${who} now manages ${d.name}.` : `${who} no longer manages ${d.name}.`)}
            />
          </div>
        );
      })}
      <div className={css.last}>
        {!renaming && <Button ref={renameButton} variant="ghost" size={28} onClick={() => { setName(d.name); setRenaming(true); }}>Rename</Button>}
        <Button variant="danger" onClick={onDelete} disabled={pending}>Delete department</Button>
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
  // Only a new outcome is passed up, so one picker's quiet doesn't wipe another's message.
  useEffect(() => { if (message) onMessage?.(message); }, [message, onMessage]);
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
      <span className="wr-select" style={{ height: '2rem' }}>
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
        <SelectChevron />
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
