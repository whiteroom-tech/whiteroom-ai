'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, DataTable, Hint, Panel, Tag, type Column } from '@whiteroom/ui';
import { ConfirmDialog } from '@/components/citadel/ConfirmDialog';
import type { OrgMemberRow } from '@/lib/organizations';
import type { Department } from '@/lib/org-departments';
import { ORG_ROLES, ROLE_LABELS, type OrgRole } from '@/lib/org-roles';
import { fmtDay } from '@/lib/format';
import { useViewerZone } from '@/hooks/useViewerZone';
import { DepartmentPicker, type DepartmentActions, type departmentIndex } from './DepartmentsPanel';
import { SelectChevron as Chevron, StatusLine, useAction, type ActionMessage, type RosterActions, type RosterPermissions } from './OrgPanels';
import css from './people.module.css';

// The org console's People card (People and fleets restyle, Phase 1). Owners
// and admins: roles, departments, Invite and Remove. Everyone else: the same
// list, read only. Nothing here authorises anything: every action re-checks
// the caller on the server.

const EDIT_HINT = 'Owners and admins see every active member’s fleets. Someone you invite sees nothing of the organization, and shares nothing, until they accept.';
const READ_HINT = 'Everyone in your organization. Owners and admins can see members’ fleets.';
const MANAGER_HINT = 'Everyone in your department. You can see their fleets and set rules on them.';


/** Name, "(you)" and the email on one line; the email alone when there is no name. */
function Person({ m, you }: { m: OrgMemberRow; you: boolean }) {
  const full = [m.name, m.email].filter(Boolean).join(' · ');
  return (
    <span className={css.who} title={full || undefined}>
      {m.name ?? m.email ?? <em>no email</em>}
      {you && <em> (you)</em>}
      {m.name && m.email && <small>{m.email}</small>}
    </span>
  );
}

/** The date waits for the viewer's zone: the server doesn't know it, so rendering it there would mismatch hydration. */
function Joined({ m }: { m: OrgMemberRow }) {
  const zone = useViewerZone();
  return <span className={css.mute}>{zone === null ? 'Joined' : `Joined ${fmtDay(m.acceptedAt ?? m.invitedAt)}`}</span>;
}

/** The read-only list: a plain member's, or a department's manager's ("People in Claims"). */
export function PeopleList({ members, viewerId, department = null }: {
  members: OrgMemberRow[];
  viewerId?: string;
  /** A department's manager: the list is that department's people, and the viewer reads as its manager. */
  department?: string | null;
}) {
  const columns: Column<OrgMemberRow>[] = [
    { key: 'person', header: 'Person', width: 'minmax(240px,2.4fr)', render: (m) => <Person m={m} you={m.userId === viewerId} /> },
    { key: 'role', header: 'Role', width: 'minmax(120px,180px)', render: (m) => <span className={css.mute}>{department && m.userId === viewerId ? 'Manager' : ROLE_LABELS[m.role]}</span> },
    { key: 'status', header: 'Status', width: 'minmax(150px,180px)', render: (m) => (m.status === 'active' ? <Joined m={m} /> : <Tag tone="warn">Invited · no reply</Tag>) },
  ];
  return (
    <Panel
      id="org-people"
      title={<>{department ? `People in ${department}` : 'People'}<Hint text={department ? MANAGER_HINT : READ_HINT} /></>}
      count={members.length}
      bodyPadding={0}
    >
      <div className={css.table}>
        <DataTable<OrgMemberRow> caption={department ? `People in ${department}` : 'People'} columns={columns} rows={members} rowKey={(m) => m.userId} rowHeight={44} />
      </div>
    </Panel>
  );
}

/** Owners and admins: roles, departments (with departments on), Invite and Remove. */
export function PeoplePanel({ members, viewerId, permissions, actions, departments }: {
  members: OrgMemberRow[];
  viewerId?: string;
  permissions: RosterPermissions;
  actions: RosterActions;
  /** WR_ORG_DEPARTMENTS on: the Department column. */
  departments?: { list: Department[]; index: ReturnType<typeof departmentIndex>; place: DepartmentActions['place'] } | null;
}) {
  const { pending, message, run: runAction } = useAction();
  const [deptMessage, setDeptMessage] = useState<ActionMessage>(null);
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<OrgRole>('member');
  // The dialog stays mounted and only opens and closes, so the keyboard returns to the button that opened it.
  const [removing, setRemoving] = useState<OrgMemberRow | null>(null);
  const [confirming, setConfirming] = useState(false);
  const inviteButton = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);
  // Cancel puts the keyboard back on Invite, which comes back once the strip closes.
  useEffect(() => {
    if (!inviting && closed.current) { closed.current = false; inviteButton.current?.focus(); }
  }, [inviting]);
  // A new action replaces an older department message, so only the latest outcome shows.
  const run: typeof runAction = (...args) => { setDeptMessage(null); return runAction(...args); };
  const closeInvite = () => { closed.current = true; setInviting(false); setEmail(''); };

  const columns: Column<OrgMemberRow>[] = [
    { key: 'person', header: 'Person', width: 'minmax(240px,2.4fr)', render: (m) => <Person m={m} you={m.userId === viewerId} /> },
    {
      key: 'role', header: 'Role', width: '132px', render: (m) => (permissions.canEdit(m) ? (
        <span className={`wr-select ${css.sel}`}>
          <select
            aria-label={`Role for ${m.email ?? m.userId}`}
            value={m.role}
            disabled={pending}
            onChange={(e) => {
              const next = e.target.value as OrgRole;
              run(() => actions.setRole(m.userId, next), `${m.email ?? 'Member'} is now ${ROLE_LABELS[next].toLowerCase()}.`);
            }}
          >
            {ORG_ROLES.filter((r) => r === m.role || permissions.assignable.includes(r)).map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </select>
          <Chevron />
        </span>
      ) : <Tag tone={m.role === 'owner' ? 'ho' : 'muted'}>{ROLE_LABELS[m.role]}</Tag>),
    },
    ...(departments ? [{
      key: 'department', header: 'Department', width: '176px', render: (m: OrgMemberRow) => (
        <DepartmentPicker key={m.userId} member={m} current={departments.index.departmentOf(m.userId)} owned={departments.index.ownedBy(m.userId)}
          departments={departments.list} place={departments.place} onMessage={setDeptMessage} />
      ),
    }] : []),
    { key: 'status', header: 'Status', width: '160px', render: (m) => (m.status === 'active' ? <Joined m={m} /> : <Tag tone="warn">Invited · no reply</Tag>) },
    {
      key: 'action', header: <span className="wr-sr-only">Actions</span>, width: '116px', render: (m) => (
        <span className={css.end}>
          {permissions.canEdit(m) && (
            <Button variant="ghost" size={28} className={css.rowact} disabled={pending} onClick={() => { setRemoving(m); setConfirming(true); }}>
              {m.status === 'active' ? 'Remove' : 'Cancel invite'}
            </Button>
          )}
        </span>
      ),
    },
  ];

  const who = (m: OrgMemberRow) => m.name ?? m.email ?? 'this member';
  const invite = removing?.status === 'invited';

  return (
    <Panel
      id="org-people"
      title={<>People<Hint text={EDIT_HINT} /></>}
      count={members.length}
      actions={!inviting && <Button ref={inviteButton} variant="primary" onClick={() => setInviting(true)}>Invite</Button>}
      bodyPadding={0}
    >
      {inviting && (
        <form
          className={css.invite}
          aria-label="Invite someone"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => actions.add(email, role), 'Invitation sent. They’ll see it next time they open WhiteRoom.', () => setEmail(''));
          }}
        >
          <input
            className="wr-input"
            type="email"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="teammate@company.com"
            aria-label="Email of the person to add"
          />
          <span className={`wr-select ${css.sel}`}>
            <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
              {permissions.assignable.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </select>
            <Chevron />
          </span>
          <Button type="submit" variant="primary" disabled={!email.trim()} busy={pending} busyLabel="Saving…">Send invite</Button>
          <Button variant="ghost" onClick={closeInvite}>Cancel</Button>
          <p>They need a WhiteRoom account first.</p>
        </form>
      )}
      {(message || deptMessage) && (
        <div className={css.foot}>
          <StatusLine message={message} />
          <StatusLine message={deptMessage} />
        </div>
      )}
      <div className={css.table}>
        <DataTable<OrgMemberRow> caption="People" columns={columns} rows={members} rowKey={(m) => m.userId} rowHeight={44} />
      </div>
      {removing && (
        <ConfirmDialog
          open={confirming}
          title={invite ? `Cancel the invitation for ${who(removing)}?` : `Remove ${who(removing)}?`}
          body={invite ? 'They won’t be able to join unless you invite them again.' : 'Their fleets stay theirs and keep running. The organization stops seeing them.'}
          confirmLabel={invite ? 'Cancel invite' : 'Remove'}
          cancelLabel={invite ? 'Keep invite' : 'Cancel'}
          busy={pending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            const m = removing;
            setConfirming(false);
            run(() => actions.remove(m.userId), m.status === 'active' ? 'Member removed.' : 'Invitation cancelled.');
          }}
        />
      )}
    </Panel>
  );
}
