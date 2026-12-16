"use client";

// Job roles on Controls (job roles spec 3.2, 15.3), kept to the page's own
// pieces: a card of role rules beside "Rules for specific agents", and one
// side panel for the roles: the list, Add job role, and one role with its
// agents and rules. Everything here reads what the page already loaded.

import { useEffect, useId, useState } from "react";
import { Button, FONT_MONO } from "@whiteroom/ui";
import { ConfirmDialog } from "@/components/citadel/ConfirmDialog";
import { fmtDay, plural } from "@/lib/format";
import { Disclosure } from "@/components/agent/Disclosure";
import { RULE_LABELS } from "@/lib/governance";
import { ruleConditionText } from "@/lib/controls-view";
import { MODE_LABEL, modeTagText } from "@/lib/vocab";
import { cleanRoleText, membershipChange, roleModeWords, ROLE_NAME_MAX, ROLE_NOTE_MAX, type MembershipChange, type RolesView } from "@/lib/job-roles";
import type { GovernanceRule, JobRole } from "@/lib/whiteroom/types";
import css from "./job-roles.module.css";

type Saved = string | null;

function Mode({ r }: { r: GovernanceRule }) {
  if (r.mode === "off") return <span className="ctl-mtag is-off">{MODE_LABEL.off}</span>;
  if (r.mode === "watch") return <span className="ctl-mtag">{MODE_LABEL.watch}</span>;
  return <span className={`ctl-mtag${r.response === "notify" ? "" : " is-block"}`}>{modeTagText(r)}</span>;
}

/** Rules by job role: like Rules for specific agents, one group per role, with Manage to open it. */
export function RolesByRoleCard({ roles, rules, row, onManage, open, onToggle }: {
  roles: readonly JobRole[];
  /** Each role's on rules, as the page groups them. */
  rules: ReadonlyMap<string, GovernanceRule[]>;
  row: (r: GovernanceRule, key: string) => React.ReactNode;
  onManage: (roleId: string) => void;
  /** A closed row (the collapsed view): its line says the roles, their rules and how many are in Enforce. */
  open: boolean;
  onToggle: () => void;
}) {
  const all = roles.flatMap((role) => rules.get(role.id) ?? []);
  const enforce = all.filter((r) => r.mode === "enforce").length;
  const summary = `${roles.length} ${plural(roles.length, "job role")} · ${all.length} ${plural(all.length, "rule")}${enforce ? ` · ${enforce} ${MODE_LABEL.enforce}` : ""}`;
  return (
    <Disclosure id="ctl-rules-roles" title="Rules by job role" summary={summary} open={open} onToggle={onToggle} flush keepMounted={false}>
      <p className="ctl-cap" style={{ margin: 0, padding: "12px 18px" }}>Each job role’s rules cover the agents in it.</p>
      {roles.map((role) => {
        const rs = rules.get(role.id) ?? [];
        const n = role.agents.length;
        return (
          <div key={role.id}>
            <div className="ctl-owner">
              <b>{role.name}</b>
              <span className="ctl-cap">{n ? `${n} ${n === 1 ? "agent" : "agents"}` : "No agents yet, so its rules aren’t running"} · {roleModeWords(rs)}</span>
              <button type="button" className="wr-link" style={{ marginLeft: "auto" }} onClick={() => onManage(role.id)} aria-label={`Manage ${role.name}`}>Manage ›</button>
            </div>
            {rs.map((r) => row(r, `${role.id}:${r.id}`))}
          </div>
        );
      })}
    </Disclosure>
  );
}

/**
 * The Job roles side panel: the list, Add job role, or one role. The page
 * shows it only where the engine sent roles, which it does for the owner alone.
 */
export function JobRolesPanel({ view, roles, rules, agents, busy, onView, onOpenRule, onCreate, onSave, onDelete, onAssign }: {
  view: RolesView;
  roles: readonly JobRole[];
  /** Every rule on each role, whatever its mode. */
  rules: ReadonlyMap<string, GovernanceRule[]>;
  /** The fleet's agents, for Add agent. */
  agents: readonly string[];
  busy: boolean;
  onView: (v: RolesView | null) => void;
  onOpenRule: (ruleId: string) => void;
  /** Each resolves to an error to show, or null once saved. */
  onCreate: (name: string, note: string) => Promise<Saved>;
  onSave: (roleId: string, name: string, note: string) => Promise<Saved>;
  onDelete: (roleId: string) => Promise<Saved>;
  onAssign: (change: MembershipChange) => Promise<Saved>;
}) {
  const close = <Button variant="ghost" size={28} onClick={() => onView(null)} aria-label="Close job roles">Close</Button>;
  const back = <button type="button" className={css.back} onClick={() => onView({ kind: "list" })}>‹ Job roles</button>;
  if (view.kind === "add") return <AddRole busy={busy} back={back} close={close} onCancel={() => onView({ kind: "list" })} onCreate={onCreate} />;
  if (view.kind === "role") {
    const role = roles.find((r) => r.id === view.roleId);
    if (!role) {
      return (
        <aside aria-label="Job role" className={`wr-panel ctl-editor ${css.panel}`}>
          <div className={css.head}><h2 className="wr-panel__title">This job role isn’t here</h2>{close}</div>
          <p className="ctl-cap" style={{ margin: 0 }}>It may have been deleted, or the link is for another fleet.</p>
          <div><Button size={32} onClick={() => onView({ kind: "list" })}>See job roles</Button></div>
        </aside>
      );
    }
    return <RoleDetail role={role} roles={roles} rules={rules} agents={agents} busy={busy} back={back} close={close} onOpenRule={onOpenRule} onSave={onSave} onDelete={onDelete} onAssign={onAssign} />;
  }
  return (
    <aside aria-label="Job roles" className={`wr-panel ctl-editor ${css.panel}`}>
      <div className={css.head}>
        <h2 className="wr-panel__title">Job roles {roles.length > 0 && <span className="wr-panel__count">{roles.length}</span>}</h2>
        {close}
      </div>
      {roles.length === 0 && (
        <>
          <p style={{ margin: 0 }}>A job role groups agents that do the same work, so one set of rules covers them all.</p>
          <p className="ctl-cap" style={{ margin: 0 }}>Optional. Today’s rules keep working.</p>
        </>
      )}
      <div><Button size={32} variant={roles.length ? "secondary" : "primary"} onClick={() => onView({ kind: "add" })}>Add job role</Button></div>
      {roles.length > 0 && (
        <ul className={css.list}>
          {roles.map((r) => (
            <li key={r.id}>
              <button type="button" className={css.li} onClick={() => onView({ kind: "role", roleId: r.id })}>
                <span className={css.liMain}>
                  <b>{r.name}</b>
                  <span className="ctl-cap">{r.agents.length ? `${r.agents.length} ${r.agents.length === 1 ? "agent" : "agents"}` : "No agents yet"} · {roleModeWords(rules.get(r.id) ?? [])}</span>
                </span>
                <span className="ctl-row__chev" aria-hidden="true">›</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

function Field({ label, value, onChange, error, max, multiline, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; error: string | null; max: number; multiline?: boolean; placeholder?: string;
}) {
  const id = useId();
  const props = {
    id, value, placeholder, maxLength: max, "aria-invalid": !!error, "aria-describedby": error ? `${id}-err` : undefined,
    className: css.input, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value),
  };
  return (
    <div className={css.field}>
      <label htmlFor={id} className={css.lbl}>{label}</label>
      {multiline ? <textarea rows={2} {...props} /> : <input type="text" autoComplete="off" {...props} />}
      {error && <p id={`${id}-err`} className={css.err} role="alert">{error}</p>}
    </div>
  );
}

/** Name and note, for Add job role and Edit. */
function RoleForm({ role, busy, submitLabel, onCancel, onSubmit }: {
  role?: JobRole; busy: boolean; submitLabel: string; onCancel: () => void; onSubmit: (name: string, note: string) => Promise<Saved>;
}) {
  const [name, setName] = useState(role?.name ?? "");
  const [note, setNote] = useState(role?.note ?? "");
  const [tried, setTried] = useState(false);
  /** The engine's refusal (a name taken, a note too long…), in its words, until the next edit. */
  const [refused, setRefused] = useState<string | null>(null);
  const nameErr = tried && !cleanRoleText(name) ? "Give the job role a name." : null;
  return (
    <form className={css.form} noValidate onSubmit={async (e) => {
      e.preventDefault();
      setTried(true);
      if (!cleanRoleText(name)) return;
      setRefused(await onSubmit(cleanRoleText(name), cleanRoleText(note)));
    }}>
      <Field label="Name" value={name} onChange={(v) => { setName(v); setRefused(null); }} error={nameErr} max={ROLE_NAME_MAX} placeholder="e.g. Claims analyst" />
      <Field label="Note (optional)" value={note} onChange={(v) => { setNote(v); setRefused(null); }} error={null} max={ROLE_NOTE_MAX} multiline placeholder="What agents in this job role do" />
      {refused && <p className={css.err} role="alert">{refused}</p>}
      <div className={css.acts}>
        <Button onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || !!nameErr}>{busy ? "Saving…" : submitLabel}</Button>
      </div>
    </form>
  );
}

function AddRole({ busy, back, close, onCancel, onCreate }: {
  busy: boolean; back: React.ReactNode; close: React.ReactNode; onCancel: () => void; onCreate: (name: string, note: string) => Promise<Saved>;
}) {
  return (
    <aside aria-label="Add job role" className={`wr-panel ctl-editor ${css.panel}`}>
      <div className={css.head}>{back}{close}</div>
      <h2 className="wr-panel__title">Add job role</h2>
      <RoleForm busy={busy} submitLabel="Add job role" onCancel={onCancel} onSubmit={onCreate} />
      <p className="ctl-cap" style={{ margin: 0 }}>You add agents and rules after it’s saved.</p>
    </aside>
  );
}

function RoleDetail({ role, roles, rules, agents, busy, back, close, onOpenRule, onSave, onDelete, onAssign }: {
  role: JobRole; roles: readonly JobRole[]; rules: ReadonlyMap<string, GovernanceRule[]>; agents: readonly string[]; busy: boolean;
  back: React.ReactNode; close: React.ReactNode; onOpenRule: (ruleId: string) => void;
  onSave: (roleId: string, name: string, note: string) => Promise<Saved>; onDelete: (roleId: string) => Promise<Saved>; onAssign: (change: MembershipChange) => Promise<Saved>;
}) {
  const [editing, setEditing] = useState(false);
  const [pick, setPick] = useState("");
  /** The membership change being confirmed: agent and where it goes (null: out of this role). */
  const [change, setChange] = useState<{ agentId: string; to: string | null } | null>(null);
  const [changeError, setChangeError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Another role: none of the last one's forms or dialogs.
  useEffect(() => { setEditing(false); setPick(""); setChange(null); setDeleting(false); }, [role.id]);
  const mine = rules.get(role.id) ?? [];
  const n = role.agents.length;
  const addable = agents.filter((a) => !role.agents.some((m) => m.id === a));
  // Worked out from the lists as they are now: after a refused save (409) they're read again, and this changes with them.
  const pending = change ? membershipChange(roles, rules, change.agentId, change.to) : null;
  return (
    <aside aria-label={role.name} className={`wr-panel ctl-editor ${css.panel}`}>
      <div className={css.head}>{back}{close}</div>
      {editing ? (
        <RoleForm role={role} busy={busy} submitLabel="Save" onCancel={() => setEditing(false)} onSubmit={async (name, note) => { const err = await onSave(role.id, name, note); if (!err) setEditing(false); return err; }} />
      ) : (
        <div className={css.titleRow}>
          <div style={{ minWidth: 0 }}>
            <h2 className="wr-panel__title">{role.name}</h2>
            {role.note && <p className="ctl-cap" style={{ margin: "2px 0 0" }}>{role.note}</p>}
          </div>
          <button type="button" className="wr-link" onClick={() => setEditing(true)}>Edit</button>
        </div>
      )}

      <section className={css.section} aria-label="Agents">
        <h3 className="gov-eyebrow">Agents {n > 0 && <span className="wr-panel__count">{n}</span>}</h3>
        {n === 0 && <p className="ctl-cap" style={{ margin: 0 }}>No agents yet, so its rules aren’t running.</p>}
        {n > 0 && (
          <ul className={css.list}>
            {role.agents.map((a) => (
              <li key={a.id} className={css.liStatic}>
                <span className={css.liMain}><span style={{ fontFamily: FONT_MONO }}>{a.id}</span><span className="ctl-cap">Since {fmtDay(a.since)}</span></span>
                <button type="button" className="wr-link" disabled={busy} onClick={() => { setChangeError(null); setChange({ agentId: a.id, to: null }); }}>Remove</button>
              </li>
            ))}
          </ul>
        )}
        {addable.length > 0 && (
          <div className={css.addRow}>
            <span className="wr-select" style={{ flex: "1 1 160px" }}>
              <select aria-label="Agent to add" value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Pick an agent</option>
                {addable.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </span>
            <Button size={32} disabled={!pick || busy} onClick={() => { setChangeError(null); setChange({ agentId: pick, to: role.id }); }}>Add…</Button>
          </div>
        )}
      </section>

      <section className={css.section} aria-label="Rules">
        <h3 className="gov-eyebrow">Rules {mine.length > 0 && <span className="wr-panel__count">{mine.length}</span>}</h3>
        {mine.length === 0 ? <p className="ctl-cap" style={{ margin: 0 }}>No rules follow this job role yet. In a rule’s Who, pick this job role.</p> : (
          <ul className={css.list}>
            {mine.map((r) => (
              <li key={r.id}>
                <button type="button" className={css.li} onClick={() => onOpenRule(r.id)}>
                  <span className={css.liMain}><span className={css.liTop}><b>{RULE_LABELS[r.ruleType]}</b><Mode r={r} /></span><span className="ctl-cap">{ruleConditionText(r)}</span></span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {mine.some((r) => r.ruleType === "call_rate" || r.ruleType === "spend_cap") && <p className="ctl-cap" style={{ margin: 0 }}>Spend caps and call rates count per agent.</p>}
      </section>

      <div className={css.foot}><Button variant="danger" onClick={() => { setDeleteError(null); setDeleting(true); }} disabled={busy}>Delete job role…</Button></div>

      {pending && change && (
        <ConfirmDialog
          open
          tone={pending.lost.length ? "danger" : "neutral"}
          title={pending.title}
          body={<MembershipBody change={pending} error={changeError} />}
          confirmLabel={pending.action}
          confirmPhrase={pending.confirmName ?? undefined}
          busy={busy}
          onConfirm={async () => {
            const err = await onAssign(pending);
            if (err) setChangeError(err);
            else { setChange(null); setPick(""); }
          }}
          onCancel={() => setChange(null)}
        />
      )}
      <ConfirmDialog
        open={deleting}
        title={mine.length ? `${role.name} can’t be deleted yet` : `Delete ${role.name}?`}
        tone={mine.length ? "neutral" : "danger"}
        body={mine.length ? (
          <p style={{ margin: 0 }}>{mine.length} {mine.length === 1 ? "rule follows" : "rules follow"} it. Move each to another scope or remove it first, so no rule is dropped or widened by accident.</p>
        ) : (<>
          <p style={{ margin: "0 0 8px" }}>{n ? `${n === 1 ? "Its agent is" : `Its ${n} agents are`} left with no job role: ${role.agents.map((a) => a.id).join(", ")}.` : "No agents are in it."} This can’t be undone.</p>
          {deleteError && <p className={css.err} role="alert">{deleteError}</p>}
        </>)}
        confirmLabel={mine.length ? "OK" : "Delete job role"}
        cancelLabel={mine.length ? "Close" : "Cancel"}
        busy={busy}
        onConfirm={async () => {
          if (mine.length) { setDeleting(false); return; }
          const err = await onDelete(role.id);
          if (err) setDeleteError(err); else setDeleting(false);
        }}
        onCancel={() => setDeleting(false)}
      />
    </aside>
  );
}

/** What changes for the agent: the rules that start and stop, the enforcing ones named first. */
function MembershipBody({ change, error }: { change: MembershipChange; error: string | null }) {
  const list = (title: string, rs: GovernanceRule[]) => rs.length > 0 && (
    <div style={{ marginTop: 10 }}>
      <p style={{ margin: "0 0 4px", fontWeight: 600, color: "var(--tx)" }}>{title}</p>
      <ul style={{ margin: 0, paddingLeft: 18 }}>{rs.map((r) => <li key={r.id}>{RULE_LABELS[r.ruleType]} · {r.mode === "off" ? MODE_LABEL.off : r.mode === "watch" ? MODE_LABEL.watch : modeTagText(r)}</li>)}</ul>
    </div>
  );
  return (
    <>
      {error && <p className={css.err} role="alert" style={{ marginBottom: 8 }}>{error}</p>}
      {change.from && change.to && <p style={{ margin: 0 }}>It’s in <b>{change.from.name}</b> now.</p>}
      {change.lost.length > 0 && <p style={{ margin: "8px 0 0", color: "var(--bad)" }}><b>It loses {change.lost.length} enforced {change.lost.length === 1 ? "rule" : "rules"}.</b> Calls they block today will go through.</p>}
      {list(`${change.starts.length} ${change.starts.length === 1 ? "rule starts" : "rules start"}`, change.starts)}
      {list(`${change.stops.length} ${change.stops.length === 1 ? "rule stops" : "rules stop"}`, change.stops)}
      {!change.starts.length && !change.stops.length && <p style={{ margin: "8px 0 0" }}>No rule starts or stops for it.</p>}
      {change.to && <p className="ctl-cap" style={{ margin: "10px 0 0" }}>Its record under these rules starts now. A compliance sign-off for it may need renewing.</p>}
    </>
  );
}
