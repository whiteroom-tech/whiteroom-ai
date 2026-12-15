'use client';

// The Controls editor's fields: chips with an add menu (models, tools,
// agents), and the inline number, in the shared control style (sunk well,
// line2 border, 7px corners).

import { useEffect, useState } from 'react';
import { FONT_MONO, Icon } from '@whiteroom/ui';
import type { GovernanceScope, JobRole, LadderEntry } from '@/lib/whiteroom/types';
import { useCopy } from '@/components/citadel/CopyChip';
import { TOOL_NAME_MAX } from '@/lib/whiteroom/client';
import { markerShort } from '@/lib/controls-view';

export const field = { background: 'var(--sunk)', border: '1px solid var(--line2)', borderRadius: 7, color: 'var(--tx)', fontSize: 'var(--fs-sm)', minHeight: '1.875rem', boxSizing: 'border-box' } as const;

export type PickGroup = { label: string; options: { id: string; label: string }[] };

/** Models people pick most, newest first; "Other…" takes any deployment name or model ID. */
export const MODEL_GROUPS: PickGroup[] = [
  { label: 'Anthropic', options: [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { id: 'claude-fable-5-1', label: 'Claude Fable 5.1' },
    { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5' },
    { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
    { id: 'claude-opus-4-20250514', label: 'Claude Opus 4' },
  ] },
  { label: 'OpenAI', options: [
    { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' }, { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' }, { id: 'gpt-6-sol', label: 'GPT-6 Sol' }, { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
    { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' }, { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' }, { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
    { id: 'gpt-5.4', label: 'GPT-5.4' }, { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini' }, { id: 'gpt-5.2', label: 'GPT-5.2' },
    { id: 'gpt-4.1', label: 'GPT-4.1' }, { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' }, { id: 'gpt-4.1-nano', label: 'GPT-4.1 Nano' },
    { id: 'gpt-4o', label: 'GPT-4o' }, { id: 'gpt-4o-mini', label: 'GPT-4o Mini' }, { id: 'o3', label: 'o3' }, { id: 'o4-mini', label: 'o4-mini' },
  ] },
  { label: 'Google', options: [{ id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' }, { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }] },
  { label: 'AWS Bedrock', options: [
    { id: 'anthropic.claude-haiku-4-5-20251001-v1:0', label: 'Claude Haiku 4.5' },
    { id: 'anthropic.claude-sonnet-4-20250514-v1:0', label: 'Claude Sonnet 4' },
    { id: 'amazon.nova-pro-v1:0', label: 'Nova Pro' }, { id: 'amazon.nova-lite-v1:0', label: 'Nova Lite' },
  ] },
  { label: 'Azure OpenAI', options: [{ id: 'azure/gpt-4.1', label: 'GPT-4.1 (via Azure)' }, { id: 'azure/gpt-4o', label: 'GPT-4o (via Azure)' }, { id: 'azure/gpt-4o-mini', label: 'GPT-4o Mini (via Azure)' }] },
];

export const TOOL_GROUPS: PickGroup[] = [
  { label: 'File & code', tools: ['read_file', 'write_file', 'list_directory', 'search_files', 'edit_file'] },
  { label: 'Web & API', tools: ['http_request', 'fetch_url', 'web_search', 'api_call'] },
  { label: 'Execution', tools: ['run_command', 'execute_code', 'shell', 'bash'] },
  { label: 'Memory & state', tools: ['get_memory', 'set_memory', 'read_context', 'save_state'] },
].map((g) => ({ label: g.label, options: g.tools.map((t) => ({ id: t, label: t })) }));

/**
 * The tool groups with the fleet's own tools first (tools_seen), those `first`
 * picks out at the top. Without fleet tools, exactly TOOL_GROUPS.
 */
export function toolGroups(fleetTools: readonly string[], first?: (tool: string) => boolean): PickGroup[] {
  if (!fleetTools.length) return TOOL_GROUPS;
  const tools = first ? [...fleetTools.filter(first), ...fleetTools.filter((t) => !first(t))] : fleetTools;
  return [{ label: 'Your fleet’s tools', options: tools.map((t) => ({ id: t, label: t })) }, ...TOOL_GROUPS];
}

export function Chip({ label, onRemove, removeLabel = `Remove ${label}` }: { label: string; onRemove: () => void; removeLabel?: string }) {
  return (
    <span className="gov-chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 2, maxWidth: '100%', overflowWrap: 'anywhere', minHeight: '1.625rem', padding: '0 2px 0 9px', borderRadius: 6, border: '1px solid var(--line2)', background: 'var(--sunk)', fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx)' }}>
      {label}
      <button type="button" onClick={onRemove} aria-label={removeLabel} style={{ background: 'none', border: 0, color: 'var(--tx2)', width: 24, height: 24, cursor: 'pointer', fontSize: 'var(--fs-md)' }}>&times;</button>
    </span>
  );
}

/** A Keywords marker: labelled Marker, the code cut to one line, and Copy for all of it. If the browser won't copy, the whole code shows to select. */
export function MarkerChip({ code, onRemove }: { code: string; onRemove: () => void }) {
  const { copied, failed, failNote, copy } = useCopy(code);
  const short = markerShort(code);
  return (
    <span className="gov-chip gov-chip--marker" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: '100%', minHeight: '1.625rem', padding: '0 2px 0 9px', borderRadius: 6, border: '1px solid var(--brand)', background: 'var(--sunk)', fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx)' }}>
      <b style={{ fontFamily: 'var(--font-sans)', fontWeight: 600, color: 'var(--brand)' }}>Marker</b>
      {failed ? <span style={{ userSelect: 'all', overflowWrap: 'anywhere' }}>{code}</span> : <span style={{ whiteSpace: 'nowrap' }}>{short}</span>}
      <button type="button" className="gov-chip__copy" onClick={copy} aria-label={copied ? undefined : `Copy marker ${short}`}>{copied ? 'Copied' : 'Copy'}</button>
      <button type="button" onClick={onRemove} aria-label={`Remove marker ${short}`} style={{ background: 'none', border: 0, color: 'var(--tx2)', width: 24, height: 24, cursor: 'pointer', fontSize: 'var(--fs-md)' }}>&times;</button>
      <span className="wr-sr-only" aria-live="polite">{copied ? 'Copied' : failNote ? 'Couldn’t copy. Select the code to copy it.' : ''}</span>
    </span>
  );
}

/** Chosen values as chips, a grouped menu to add more, and "Other…" for one that isn't listed (without `otherLabel`, only the listed ones). */
export function GroupPicker({ values, onChange, groups, addLabel, otherLabel, placeholder, ariaLabel = addLabel, chooseLabel = addLabel, maxLength = TOOL_NAME_MAX }: {
  values: string[];
  onChange: (next: string[]) => void;
  groups: PickGroup[];
  addLabel: string;
  /** The "Other…" line; leave out where only the listed values can be picked. */
  otherLabel?: string;
  placeholder?: string;
  /** The add menu's name for screen readers, when addLabel ("+ add agent") reads badly. */
  ariaLabel?: string;
  /** The menu's first line, where it opens: never an option, so opening it adds nothing. */
  chooseLabel?: string;
  /**
   * The longest name it takes. The default is the engine's 128 (MAX_TAG): every
   * list the picker fills (tools, agents, and model ids for Model allowlist and
   * routing) goes through the engine's cleanList, which takes up to 128.
   */
  maxLength?: number;
}) {
  const [other, setOther] = useState<string | null>(null);
  const labelOf = (id: string) => groups.flatMap((g) => g.options).find((o) => o.id === id)?.label ?? id;
  const add = (v: string) => { const t = v.trim().slice(0, maxLength); if (t && !values.includes(t)) onChange([...values, t]); };
  const addOther = () => { if (other !== null) add(other); setOther(null); };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        {values.map((v) => <Chip key={v} label={labelOf(v)} onRemove={() => onChange(values.filter((x) => x !== v))} />)}
        {/* Looks like a button; the native menu under it keeps the keyboard and screen readers working. */}
        <span className="wr-btn wr-btn--secondary wr-btn--h28 gov-addpick">
          <span aria-hidden="true">{addLabel}</span>
          <select
            aria-label={ariaLabel}
            value=""
            onChange={(e) => { const v = e.target.value; if (v === '__other__') setOther(''); else if (v) add(v); }}
          >
          <option value="">{chooseLabel}</option>
          {groups.map((g) => {
            const left = g.options.filter((o) => !values.includes(o.id));
            return left.length ? <optgroup key={g.label} label={g.label}>{left.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</optgroup> : null;
          })}
          {otherLabel && <option value="__other__">{otherLabel}</option>}
          </select>
        </span>
      </div>
      {other !== null && otherLabel && (
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="gov-field"
            autoFocus
            aria-label={otherLabel}
            placeholder={placeholder}
            value={other}
            onChange={(e) => setOther(e.target.value.slice(0, maxLength))}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOther(); } if (e.key === 'Escape') setOther(null); }}
            style={{ ...field, padding: '0 10px', flex: '1 1 160px', minWidth: 0, fontFamily: FONT_MONO }}
          />
          <button type="button" className="wr-btn wr-btn--secondary wr-btn--h32" onClick={addOther}>Add</button>
        </div>
      )}
    </div>
  );
}

/**
 * The Tool list and Loop breaker picker. Shown, it asks for the fleet's tools
 * (`onShow`); once known they're a first group and the menu opens on "Choose a
 * tool…". Until then, and without them, it's the plain tool picker.
 */
export function ToolPicker({ values, onChange, fleetTools, onShow, first, ariaLabel = 'Add a tool', maxLength, otherLabel = 'Other (type tool name)…' }: {
  values: string[];
  onChange: (next: string[]) => void;
  fleetTools: readonly string[];
  onShow: () => void;
  first?: (tool: string) => boolean;
  /** Its name for a screen reader, when an editor has two pickers. */
  ariaLabel?: string;
  /** The longest name it takes, where a list takes longer ones than the default. */
  maxLength?: number;
  /** The "Other…" line, where a list takes more than a whole name. */
  otherLabel?: string;
}) {
  useEffect(() => { onShow(); }, [onShow]);
  return (
    <GroupPicker values={values} onChange={onChange} groups={toolGroups(fleetTools, first)} chooseLabel={fleetTools.length ? 'Choose a tool…' : undefined}
      addLabel="+ Add tool" ariaLabel={ariaLabel} otherLabel={otherLabel} placeholder="tool name" maxLength={maxLength} />
  );
}

/** All agents, or chosen ones; an empty choice applies to none, and Save says so. */
export function ScopeField({ scope, agents, onChange, namedOnly = false, roles, roleId = null, onRole }: {
  scope: GovernanceScope; agents: string[]; onChange: (s: GovernanceScope) => void;
  /** The rule can't cover all agents (Model routing): only the agents to pick, with no All agents choice. */
  namedOnly?: boolean;
  /** The fleet's job roles, where they're on: "A job role" is offered. Never for Model routing. */
  roles?: readonly JobRole[];
  /** The job role the rule follows, or null. */
  roleId?: string | null;
  /** Puts the rule on a job role with its agents, or takes it off one (null) keeping the agents given. */
  onRole?: (roleId: string | null, scope: GovernanceScope) => void;
}) {
  const chosen = scope === 'all' ? [] : scope;
  const offerRoles = !namedOnly && !!onRole && !!roles && (roles.length > 0 || !!roleId);
  const role = roleId ? roles?.find((r) => r.id === roleId) ?? null : null;
  const pick = roleId ? 'role' : scope === 'all' ? 'all' : 'some';
  const choose = (v: string) => {
    if (v === 'role') { const first = roles?.[0]; if (first && onRole) onRole(first.id, first.agents.map((a) => a.id)); return; }
    // Off a role: Specific agents keeps who it covers now, so nothing changes until they're edited.
    if (roleId && onRole) { onRole(null, v === 'all' ? 'all' : chosen); return; }
    onChange(v === 'all' ? 'all' : []);
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {!namedOnly && (
        <FieldSelect label="Which agents this rule applies to" value={pick} onChange={choose} style={{ alignSelf: 'flex-start' }}>
          <option value="all">All agents</option>
          <option value="some">Specific agents</option>
          {offerRoles && <option value="role">A job role</option>}
        </FieldSelect>
      )}
      {roleId && onRole && (
        <>
          <FieldSelect label="Job role" value={roleId} onChange={(id) => { const r = roles?.find((x) => x.id === id); if (r) onRole(r.id, r.agents.map((a) => a.id)); }} style={{ alignSelf: 'flex-start' }}>
            {!role && <option value={roleId}>A job role that isn’t here</option>}
            {roles?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </FieldSelect>
          <p style={{ margin: 0, fontSize: 'var(--fs-sm)', lineHeight: 1.5, color: 'var(--tx2)' }}>
            {!role ? 'Covers the agents it had.'
              : role.agents.length === 0 ? 'No agents in this job role yet, so the rule won’t run until one is added.'
              : `${role.agents.length} ${role.agents.length === 1 ? 'agent' : 'agents'} now. Follows who’s in the job role.`}
          </p>
        </>
      )}
      {/* A named-only rule that somehow covers all agents still gets the picker, so there is a way to fix it. */}
      {!roleId && (scope !== 'all' || namedOnly) && (
        <>
          {/* Agents the fleet has seen, or any name typed in: a rule can cover an agent before its first call. */}
          <GroupPicker values={chosen} onChange={onChange} groups={agents.length ? [{ label: 'Agents', options: agents.map((a) => ({ id: a, label: a })) }] : []}
            addLabel="+ Add agent" ariaLabel="Add an agent" otherLabel="Other (type an agent name)…" placeholder="agent name" />
          {agents.length === 0 && (
            <p style={{ margin: 0, fontSize: 'var(--fs-sm)', lineHeight: 1.5, color: 'var(--tx2)' }}>No agents have made a call yet. Pick Other to type an agent’s name.</p>
          )}
        </>
      )}
    </div>
  );
}

/** A number typed in a sentence; kept as text until Save, so "1,0" isn't forced into 10. */
export function NumberField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <input
      className="gov-field"
      type="text"
      inputMode="decimal"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value.slice(0, 16))}
      style={{ ...field, width: 96, padding: '0 10px', fontFamily: FONT_MONO, textAlign: 'right' }}
    />
  );
}

/** A native select in the shared select style (the chevron SelectChip uses). */
export function FieldSelect({ label, value, onChange, style, id, children }: { label: string; value: string; onChange: (v: string) => void; style?: React.CSSProperties; /** For a visible <label htmlFor>. */ id?: string; children: React.ReactNode }) {
  return (
    <span className="wr-select gov-select" style={style}>
      <select id={id} className="gov-field" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
      <Icon name="chevronDown" size={10} strokeWidth={2.5} />
    </span>
  );
}

/** What a deployment can be said to run: the makers' own model IDs. */
const RUNS_GROUPS = MODEL_GROUPS.filter((g) => g.label === 'Anthropic' || g.label === 'OpenAI');
const LISTED_MODELS = new Set(MODEL_GROUPS.flatMap((g) => g.options.map((o) => o.id)));

/**
 * A typed name that reads as a maker's own model ID, which needs no model
 * picked for it. The whole name has to fit: "gpt-4.1-mini" and "o3" do,
 * "gpt-4-prod" and "o3-team" are names an owner made up.
 */
const DATED = '(-\\d{4}-\\d{2}-\\d{2}|-\\d{8})?';
const OPENAI_ID = `gpt-\\d+(\\.\\d+)?[a-z]?(-(mini|nano|sol|luna|terra|astra))?${DATED}|o\\d(-(mini|pro))?${DATED}`;
const MODEL_ID = new RegExp([
  `^(azure/)?(${OPENAI_ID})$`,
  `^claude-(opus|sonnet|haiku|fable)(-\\d+){1,3}$`,
  '^gemini-\\d+(\\.\\d+)?-(pro|flash)(-lite)?$',
  // A Bedrock ID: a geography or none, the maker and its model family, and the version.
  '^((us|eu|apac|global)\\.)?(anthropic\\.claude-|amazon\\.nova-|meta\\.llama|mistral\\.mistral-)[a-z0-9-]+(-v\\d+(:\\d+)?)?$',
].join('|'), 'i');

/** The entries of a model list that could be a deployment: names that aren't a model ID, and any that already say what they run. */
export const typedEntries = (ladder: LadderEntry[]): LadderEntry[] => ladder.filter((e) => typeof e !== 'string' || !(LISTED_MODELS.has(e) || MODEL_ID.test(e)));

/**
 * For each typed name on a model list, the model it runs. A deployment is
 * named by its owner, so the name alone doesn't say. Shows nothing for a
 * list picked from the menu.
 */
export function DeploymentModels({ ladder, onChange }: { ladder: LadderEntry[]; onChange: (next: LadderEntry[]) => void }) {
  const typed = typedEntries(ladder);
  if (!typed.length) return null;
  const setRuns = (id: string, is: string) => onChange(ladder.map((e) => ((typeof e === 'string' ? e : e.id) === id ? (is ? { id, is } : id) : e)));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {typed.map((e) => {
        const id = typeof e === 'string' ? e : e.id, is = typeof e === 'string' ? '' : e.is;
        return (
          <div key={id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 'var(--fs-md)' }}>
            <span style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', overflowWrap: 'anywhere' }}>{id}</span>
            runs
            <FieldSelect label={`Model that ${id} runs`} value={is} onChange={(v) => setRuns(id, v)}>
              <option value="">Not a deployment</option>
              {/* One saved from elsewhere that the menu doesn't list stays as it is. */}
              {is && !RUNS_GROUPS.some((g) => g.options.some((o) => o.id === is)) && <option value={is}>{is}</option>}
              {RUNS_GROUPS.map((g) => <optgroup key={g.label} label={g.label}>{g.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</optgroup>)}
            </FieldSelect>
          </div>
        );
      })}
      <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>If a name is your own deployment, pick the model it runs. A deployment with none picked keeps the model its calls asked for.</p>
    </div>
  );
}

/** A small select in a sentence (unit, period). */
export function InlineSelect<V extends string>({ value, onChange, options, label }: { value: V; onChange: (v: V) => void; options: V[]; label: string }) {
  return (
    <FieldSelect label={label} value={value} onChange={(v) => onChange(v as V)}>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </FieldSelect>
  );
}
