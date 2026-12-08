'use client';

// Agent page › Register (industry checks Phase 4): what the owner tells us
// about an agent, and each tool's system and data types. Every answer is
// "You told us"; WhiteRoom doesn't check it. The owner edits; a reviewer of
// the fleet reads it. The server checks both on every call
// (agent-register-actions). On each save the BFF records the entry's hash in
// the audit trail (agent_register_noted); an engine without that action
// leaves the save in place and the panel says it isn't recorded yet.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Banner, Button, FONT_MONO, Panel, SegmentedControl, SelectChip, Tag, TextInput } from '@whiteroom/ui';
import { loadAgentRegister, saveAgentRegister, type RegisterView } from '@/lib/agent-register-actions';
import { agentRegisterNoted, isUnknownAction, WhiteRoomApiError } from '@/lib/whiteroom/client';
import { clearPackStatus } from '@/lib/pack-status-shared';
import {
  AREA_LABEL, DATA_TYPES, offeredAreas, dataText, dataTypeLabel, DECISION_ROLE_LABEL, DECISION_ROLES, emptyEntry, isDataType, isHttpsLink, LIMITS,
  NOT_NOTED, NOTE_AGENT_NOT_FOUND, NOTE_FAILED, REGISTER_NOTE, REGISTER_NOTE_REVIEWER, REGISTER_TITLE, RISK_LABEL, RISK_RATINGS, STATUS_LABEL, STATUSES, TOLD,
  type Area, type DataType, type RegisterEntry, type RegisterTool,
} from '@/lib/agent-register';
import { usePacks } from '@/hooks/usePacks';
import { formatInZone } from '@/lib/zone-time';
import { useFootprint } from '@/components/audit/Footprint';

export type RegisterNote = { tone: 'ok' | 'warn' | 'bad'; text: string };
export type RegisterPrefill = { tool: string; system?: string; dataTypes?: DataType[] };

/**
 * The draft with a prefilled system or data types for one tool. Only an
 * empty system, and only empty data types, are filled: what the owner typed
 * or picked stays, and so does every other field. The same draft when
 * nothing goes in.
 */
export function withPrefill(draft: RegisterEntry, prefill: RegisterPrefill): RegisterEntry {
  const old = draft.tools.find((t) => t.tool === prefill.tool);
  const system = (prefill.system ?? '').trim().slice(0, LIMITS.system);
  const dataTypes = [...new Set((prefill.dataTypes ?? []).filter(isDataType))].sort();
  const fillSystem = !!system && !old?.system.trim();
  const fillData = dataTypes.length > 0 && !old?.dataTypes.length;
  if (!fillSystem && !fillData) return draft;
  if (!old && draft.tools.length >= LIMITS.tools) return draft;
  const base = old ?? { tool: prefill.tool, system: '', dataTypes: [] };
  return { ...draft, tools: [...draft.tools.filter((t) => t.tool !== prefill.tool), { ...base, ...(fillSystem && { system }), ...(fillData && { dataTypes }) }] };
}

/** Reads one agent's register. A reply for another agent (it landed after a switch) is dropped. `skip`: nothing is read. */
export function useAgentRegister(fleetId: string, agentId: string | null, skip = false, read: typeof loadAgentRegister = loadAgentRegister) {
  const key = `${fleetId}/${agentId ?? ''}`;
  const [state, setState] = useState<{ key: string; view: RegisterView } | null>(null);
  const current = useRef(key);
  current.current = key;
  const load = useCallback(async () => {
    if (skip || !agentId) return;
    const asked = key;
    const view = await read(fleetId, agentId).catch((): RegisterView => ({ ok: false, kind: 'error', error: 'Couldn’t load the register. Try again.' }));
    if (current.current === asked) setState({ key: asked, view });
  }, [fleetId, agentId, key, read, skip]);
  useEffect(() => { void load(); }, [load]);
  /** After a save: the view the panel and the footprint show, without reading again. */
  const set = useCallback((view: RegisterView) => setState({ key, view }), [key]);
  return { view: state?.key === key ? state.view : null, reload: load, set };
}

type Deps = { save: typeof saveAgentRegister; note: typeof agentRegisterNoted };
/** The save and the audit-trail note, so a preview or a test can stand in for them. */
export type RegisterDeps = Deps;
const DEPS: Deps = { save: saveAgentRegister, note: agentRegisterNoted };

/** Asks the engine to record the saved entry's hash. An older engine (Unknown action) leaves it saved and not recorded. */
export async function noteRegister(fleetId: string, agentId: string, deps: Pick<Deps, 'note'> = DEPS): Promise<{ noted: boolean; note: RegisterNote; retry: boolean }> {
  try {
    await deps.note(fleetId, agentId);
    return { noted: true, note: { tone: 'ok', text: 'Saved.' }, retry: false };
  } catch (e) {
    if (isUnknownAction(e)) return { noted: false, note: { tone: 'warn', text: NOT_NOTED }, retry: false };
    // The engine doesn't know the agent yet: trying again now can't help.
    if (e instanceof WhiteRoomApiError && e.status === 404 && e.code === 'agent_not_found') return { noted: false, note: { tone: 'warn', text: NOTE_AGENT_NOT_FOUND }, retry: false };
    return { noted: false, note: { tone: 'warn', text: NOTE_FAILED }, retry: true };
  }
}

/** Saves the draft, then always asks the engine to record it: a repeat of its last hash writes nothing there. */
export async function saveRegister(fleetId: string, agentId: string, draft: RegisterEntry, deps: Deps = DEPS): Promise<{ entry: RegisterEntry | null; updatedAt: string | null; noted: boolean; note: RegisterNote; retry: boolean }> {
  const res = await deps.save(fleetId, agentId, draft).catch(() => ({ ok: false as const, error: 'Couldn’t save. Try again.' }));
  clearPackStatus(); // whether or not the save went through
  if (!res.ok) return { entry: null, updatedAt: null, noted: false, note: { tone: 'bad', text: res.error }, retry: false };
  return { entry: res.entry, updatedAt: res.updatedAt, ...(await noteRegister(fleetId, agentId, deps)) };
}

const cap = { margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;
const labelStyle = { fontSize: 'var(--fs-sm)', fontWeight: 600 } as const;
const told = <Tag tone="muted">{TOLD}</Tag>;
const day = (d: string) => formatInZone(`${d}T12:00:00Z`, { month: 'short', day: 'numeric', year: 'numeric' }) || d;
const savedAt = (iso: string) => formatInZone(iso, { month: 'short', day: 'numeric', year: 'numeric' }) || iso;
const yesNo = (v: boolean | null) => (v === null ? null : v ? 'Yes' : 'No');
const NOT_ANSWERED = 'Not answered';

/**
 * The panel for a loaded view. Nothing for a viewer who isn't the owner or a
 * reviewer, or below the plan (the review already says so). `toolNames`: the
 * tools the footprint saw, offered for labels beside any already labeled.
 */
export function RegisterPanelView({ view, agentId, toolNames = [], onSaved, onRetry, deps, fleetId, prefill, onPrefilled, areas }: {
  view: RegisterView | null; agentId: string; fleetId: string; toolNames?: readonly string[];
  /**
   * One tool's system or data types to put in the owner's form (from the
   * footprint's "Use as label"). Each goes in only if that tool's is empty in
   * the form, and nothing is saved until the owner presses Save.
   */
  prefill?: RegisterPrefill | null;
  /** Once the form has taken the prefill, so it isn't put in again. */
  onPrefilled?: () => void;
  /** After a save: the new view. */
  onSaved?: (view: RegisterView) => void;
  onRetry?: () => void;
  deps?: Deps;
  /** The areas the picker offers; unset: from the fleet's packs that are on. A preview or test gives its own. */
  areas?: readonly Area[];
}) {
  // Nothing while it loads: most viewers who aren't the owner or a reviewer never see it.
  if (!view) return null;
  if (!view.ok) {
    if (view.kind !== 'error') return null;
    return <Panel id="register" title={REGISTER_TITLE}><Banner variant="error" actions={onRetry && <Button size={28} onClick={onRetry}>Try again</Button>}>Couldn’t load the register.</Banner></Panel>;
  }
  if (view.role === 'reviewer') return <RegisterReadOnly view={view} />;
  return <RegisterEditor key={`${fleetId}/${agentId}`} view={view} agentId={agentId} fleetId={fleetId} toolNames={toolNames} onSaved={onSaved} deps={deps} prefill={prefill} onPrefilled={onPrefilled} areas={areas} />;
}

/** A reviewer's view: every answer as the owner gave it, marked "You told us". Nothing to change. */
export function RegisterReadOnly({ view }: { view: Extract<RegisterView, { ok: true }> }) {
  const e = view.entry;
  const row = (label: string, value: React.ReactNode) => (
    <div style={{ display: 'grid', gap: 2 }}>
      <span style={labelStyle}>{label}</span>
      <span style={{ fontSize: 'var(--fs-sm)', color: value ? undefined : 'var(--tx2)', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{value || NOT_ANSWERED}</span>
    </div>
  );
  return (
    <Panel id="register" title={REGISTER_TITLE} actions={told}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10 }} data-register="read-only">
        <p style={cap}>{REGISTER_NOTE_REVIEWER}</p>
        {!e ? <p style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>The owner hasn’t filled this in yet.</p> : (
          <>
            {row('Status', STATUS_LABEL[e.status])}
            {row('Use case', e.useCase)}
            {row('Operational area', e.area && AREA_LABEL[e.area])}
            {row('Direct consumer impact', yesNo(e.consumerImpact))}
            {row('Material financial impact', yesNo(e.financialImpact))}
            {row('Role in decisions', e.decisionRole && DECISION_ROLE_LABEL[e.decisionRole])}
            {row('Inherent risk (owner’s rating)', e.riskRating && RISK_LABEL[e.riskRating])}
            {row('Last tested', e.lastTested && `${day(e.lastTested.on)}${e.lastTested.what ? `: ${e.lastTested.what}` : ''}`)}
            {row('Evidence', e.evidence.length ? (
              <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 2, overflowWrap: 'anywhere' }}>
                {e.evidence.map((x, i) => <li key={i}>{x.name}: {isHttpsLink(x.where) ? <a href={x.where} className="wr-link" target="_blank" rel="noopener noreferrer">{x.where}</a> : x.where}</li>)}
              </ul>
            ) : null)}
            {row('Tool labels', e.tools.length ? (
              <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 2 }}>
                {e.tools.map((t) => <li key={t.tool}><span style={{ fontFamily: FONT_MONO }}>{t.tool}</span>: {[t.system || null, dataText(t)].filter(Boolean).join(' · ')}</li>)}
              </ul>
            ) : null)}
            {view.updatedAt && <p style={cap}>Last changed {savedAt(view.updatedAt)}.</p>}
          </>
        )}
      </div>
    </Panel>
  );
}

type Tri = 'yes' | 'no' | 'unset';
const triOf = (v: boolean | null): Tri => (v === null ? 'unset' : v ? 'yes' : 'no');
const boolOf = (t: Tri): boolean | null => (t === 'unset' ? null : t === 'yes');
const TRI = [{ value: 'yes' as const, label: 'Yes' }, { value: 'no' as const, label: 'No' }, { value: 'unset' as const, label: 'Not answered' }];

/** The picker's areas: the offered ones, and the stored one when it isn't among them (shown, never rewritten). */
export function areaChoices(offered: readonly Area[], stored: Area | null): readonly Area[] {
  return stored && !offered.includes(stored) ? [...offered, stored] : offered;
}

/** The owner's form. Starts from the saved entry, or an empty one. */
function RegisterEditor({ view, agentId, fleetId, toolNames, onSaved, deps, prefill, onPrefilled, areas: given }: {
  view: Extract<RegisterView, { ok: true }>; agentId: string; fleetId: string; toolNames: readonly string[];
  onSaved?: (view: RegisterView) => void; deps?: Deps;
  prefill?: RegisterPrefill | null; onPrefilled?: () => void;
  /** The areas to offer; unset: the union over the fleet's packs that are on (the shared packs read). */
  areas?: readonly Area[];
}) {
  // The owner's form only, so the packs read (owner only) can answer. Not read when a preview gives the list.
  const packs = usePacks(given ? null : fleetId).load;
  const offered = given ?? offeredAreas(packs.kind === 'ok' && packs.data.fleetId === fleetId ? packs.data : null);
  const id = useId();
  const [draft, setDraft] = useState<RegisterEntry>(() => view.entry ?? emptyEntry(agentId));
  const [tested, setTested] = useState(() => ({ on: view.entry?.lastTested?.on ?? '', what: view.entry?.lastTested?.what ?? '' }));
  const [newTool, setNewTool] = useState('');
  const [added, setAdded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<RegisterNote | null>(null);
  const [retry, setRetry] = useState(false);
  const [noted, setNoted] = useState(view.noted);
  const set = <K extends keyof RegisterEntry>(k: K, v: RegisterEntry[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const labeled = new Map(draft.tools.map((t) => [t.tool, t]));
  const rows = [...new Set([...toolNames, ...added, ...draft.tools.map((t) => t.tool)])].sort();
  const setTool = (tool: string, patch: Partial<Omit<RegisterTool, 'tool'>>) => setDraft((d) => {
    const old = d.tools.find((t) => t.tool === tool) ?? { tool, system: '', dataTypes: [] };
    return { ...d, tools: [...d.tools.filter((t) => t.tool !== tool), { ...old, ...patch }] };
  });

  // "Use as label": the place or data types go into the live draft, then the field is shown and focused. Nothing is saved here.
  const form = useRef<HTMLDivElement>(null);
  const [focusTool, setFocusTool] = useState<{ tool: string; field: 'system' | 'data' } | null>(null);
  const prefilled = useRef(onPrefilled);
  prefilled.current = onPrefilled;
  // The latest draft, for the effect below.
  const live = useRef({ draft });
  live.current = { draft };
  useEffect(() => {
    // While a save is in flight the form is about to become what the server kept: the place waits for it to land.
    if (!prefill || busy) return;
    prefilled.current?.();
    // Refused (the system isn't empty, or the register is full): nothing changes, and no row is focused later.
    const next = withPrefill(live.current.draft, prefill);
    if (next === live.current.draft) { setFocusTool(null); return; }
    setDraft((d) => withPrefill(d, prefill));
    // The field that changed: the system if it went in, else the data types.
    const old = live.current.draft.tools.find((t) => t.tool === prefill.tool);
    const now = next.tools.find((t) => t.tool === prefill.tool);
    setFocusTool({ tool: prefill.tool, field: now?.system !== (old?.system ?? '') ? 'system' : 'data' });
  }, [prefill, busy]);
  useEffect(() => {
    if (focusTool === null) return;
    const row = [...(form.current?.querySelectorAll<HTMLElement>('[data-tool-label]') ?? [])].find((r) => r.dataset.toolLabel === focusTool.tool);
    const input = focusTool.field === 'data' ? row?.querySelector<HTMLElement>('summary') : row?.querySelector<HTMLInputElement>('input[type="text"], input:not([type])');
    // One try: a row that isn't there now is never focused by a later change.
    setFocusTool(null);
    if (!input) return;
    input.scrollIntoView?.({ block: 'center' });
    input.focus({ preventScroll: true });
  }, [focusTool, draft]);

  async function save() {
    setBusy(true);
    setNote(null);
    const lastTested = tested.on || tested.what.trim() ? { on: tested.on, what: tested.what } : null;
    const got = await saveRegister(fleetId, agentId, { ...draft, lastTested }, deps);
    setBusy(false);
    setNote(got.note);
    setRetry(got.retry);
    if (got.entry) {
      // The entry as the server kept it (trimmed, empty tool rows dropped).
      setDraft(got.entry);
      setTested({ on: got.entry.lastTested?.on ?? '', what: got.entry.lastTested?.what ?? '' });
      setNoted(got.noted);
      onSaved?.({ ok: true, role: 'owner', entry: got.entry, noted: got.noted, updatedAt: got.updatedAt });
    }
  }

  async function noteAgain() {
    setBusy(true);
    const got = await noteRegister(fleetId, agentId, deps);
    setBusy(false);
    setNote(got.note);
    setRetry(got.retry);
    setNoted(got.noted);
  }

  const field = (label: string, input: React.ReactNode, htmlFor?: string) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4 }}>
      {htmlFor ? <label htmlFor={htmlFor} style={labelStyle}>{label}</label> : <span style={labelStyle}>{label}</span>}
      {input}
    </div>
  );

  return (
    <Panel id="register" title={REGISTER_TITLE} actions={told}>
      <div ref={form} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }} data-register="edit">
        <p style={cap}>{REGISTER_NOTE}</p>
        {field('Status', <SelectChip label="Status" value={draft.status} onChange={(v) => set('status', v)} options={STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />)}
        {field('Use case', (
          <textarea id={`${id}-use`} className="wr-input" rows={3} maxLength={LIMITS.useCase} value={draft.useCase} disabled={busy}
            onChange={(e) => set('useCase', e.target.value)} style={{ padding: '6px 10px', resize: 'vertical', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box' }} />
        ), `${id}-use`)}
        {field('Operational area', (
          <SelectChip label="Operational area" value={draft.area ?? ''} onChange={(v) => set('area', v === '' ? null : v)}
            options={[{ value: '' as const, label: NOT_ANSWERED }, ...areaChoices(offered, draft.area).map((a) => ({ value: a, label: AREA_LABEL[a] }))]} />
        ))}
        {field('Direct consumer impact', <SegmentedControl label="Direct consumer impact" options={TRI} value={triOf(draft.consumerImpact)} onChange={(v) => set('consumerImpact', boolOf(v))} />)}
        {field('Material financial impact', <SegmentedControl label="Material financial impact" options={TRI} value={triOf(draft.financialImpact)} onChange={(v) => set('financialImpact', boolOf(v))} />)}
        {field('Role in decisions', (
          <SelectChip label="Role in decisions" value={draft.decisionRole ?? ''} onChange={(v) => set('decisionRole', v === '' ? null : v)}
            options={[{ value: '' as const, label: NOT_ANSWERED }, ...DECISION_ROLES.map((r) => ({ value: r, label: DECISION_ROLE_LABEL[r] }))]} />
        ))}
        {field('Inherent risk (your rating)', (
          <SelectChip label="Inherent risk (your rating)" value={draft.riskRating ?? ''} onChange={(v) => set('riskRating', v === '' ? null : v)}
            options={[{ value: '' as const, label: NOT_ANSWERED }, ...RISK_RATINGS.map((r) => ({ value: r, label: RISK_LABEL[r] }))]} />
        ))}
        <p style={cap}>The business owner is this agent’s contact.</p>
        {field('Last tested', (
          <div style={{ display: 'grid', gap: 6 }}>
            <input id={`${id}-tested`} type="date" className="wr-input" style={{ width: '100%', boxSizing: 'border-box' }} value={tested.on} disabled={busy} onChange={(e) => setTested((t) => ({ ...t, on: e.target.value }))} />
            <TextInput className="w-full" ariaLabel="What was tested" placeholder="What was tested" value={tested.what} maxLength={LIMITS.testedWhat} disabled={busy} onChange={(v) => setTested((t) => ({ ...t, what: v }))} />
          </div>
        ), `${id}-tested`)}

        {field('Evidence', (
          <div style={{ display: 'grid', gap: 6 }}>
            {draft.evidence.map((x, i) => (
              <div key={i} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <div style={{ flex: '1 1 140px', minWidth: 0, display: 'grid' }}>
                  <TextInput className="w-full" ariaLabel={`Evidence ${i + 1} name`} placeholder="Document name" value={x.name} maxLength={LIMITS.evidenceName} disabled={busy}
                    onChange={(v) => set('evidence', draft.evidence.map((y, j) => (j === i ? { ...y, name: v } : y)))} />
                </div>
                <div style={{ flex: '1 1 160px', minWidth: 0, display: 'grid' }}>
                  <TextInput className="w-full" ariaLabel={`Evidence ${i + 1} page or link`} placeholder="Page, or https:// link" value={x.where} maxLength={LIMITS.evidenceWhere} disabled={busy}
                    onChange={(v) => set('evidence', draft.evidence.map((y, j) => (j === i ? { ...y, where: v } : y)))} />
                </div>
                <Button size={28} variant="ghost" disabled={busy} aria-label={`Remove evidence ${i + 1}`} onClick={() => set('evidence', draft.evidence.filter((_, j) => j !== i))}>Remove</Button>
              </div>
            ))}
            {draft.evidence.length < LIMITS.evidence && (
              <div><Button size={28} disabled={busy} onClick={() => set('evidence', [...draft.evidence, { name: '', where: '' }])}>Add evidence</Button></div>
            )}
          </div>
        ))}

        <div style={{ display: 'grid', gap: 6 }}>
          <span style={labelStyle}>Tool labels</span>
          <p style={cap}>The system each tool belongs to and the data it handles. Shown in the footprint as “You told us”.</p>
          {rows.length === 0 && <p style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>No tools seen yet. Add one by name.</p>}
          {rows.map((tool) => {
            const t = labeled.get(tool);
            const picked = t?.dataTypes ?? [];
            return (
              <div key={tool} data-tool-label={tool} style={{ display: 'grid', gap: 4, padding: '8px 0', borderTop: '1px solid var(--line)' }}>
                <span style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', overflowWrap: 'anywhere' }}>{tool}</span>
                <TextInput className="w-full" ariaLabel={`System for ${tool}`} placeholder="System" value={t?.system ?? ''} maxLength={LIMITS.system} disabled={busy}
                  onChange={(v) => setTool(tool, { system: v })} />
                <details>
                  <summary style={{ fontSize: 'var(--fs-sm)', cursor: 'pointer' }}>{dataText(t) ?? 'Pick data types'}</summary>
                  <div role="group" aria-label={`Data types for ${tool}`} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '4px 12px', paddingTop: 6 }}>
                    {DATA_TYPES.map((d: DataType) => (
                      <label key={d} style={{ display: 'flex', gap: 6, alignItems: 'flex-start', fontSize: 'var(--fs-sm)' }}>
                        <input type="checkbox" checked={picked.includes(d)} disabled={busy}
                          onChange={(e) => setTool(tool, { dataTypes: e.target.checked ? [...picked, d].sort() : picked.filter((x) => x !== d) })} />
                        {dataTypeLabel(d)}
                      </label>
                    ))}
                  </div>
                </details>
              </div>
            );
          })}
          {draft.tools.length < LIMITS.tools && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0, display: 'grid' }}>
                <TextInput className="w-full" ariaLabel="Tool name" placeholder="Tool name" mono value={newTool} maxLength={LIMITS.tool} disabled={busy} onChange={setNewTool} />
              </div>
              <Button size={28} disabled={busy || !newTool.trim() || rows.includes(newTool.trim())}
                onClick={() => { setAdded((a) => [...a, newTool.trim()]); setNewTool(''); }}>Add tool</Button>
            </div>
          )}
        </div>

        {note ? <p role="status" style={{ ...cap, color: note.tone === 'ok' ? 'var(--ok)' : note.tone === 'bad' ? 'var(--bad)' : 'var(--warn-tx)' }}>{note.text}</p>
          : view.entry && !noted ? <p style={{ ...cap, color: 'var(--warn-tx)' }}>Not in the audit trail yet.</p> : null}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Button variant="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</Button>
          {(retry || (!note && view.entry && !noted)) && <Button disabled={busy} onClick={() => void noteAgain()}>Record in audit trail</Button>}
          {view.updatedAt && <span style={cap}>Last saved {savedAt(view.updatedAt)}</span>}
        </div>
      </div>
    </Panel>
  );
}

/**
 * The register on the agent page, with its own read. For the owner, the
 * tools the agent's footprint saw are offered for labels; the footprint is
 * read only once the register shows the owner can edit (so the plan and the
 * owner check have passed).
 */
export function AgentRegisterPanel({ fleetId, agentId, onView }: {
  fleetId: string; agentId: string;
  /** The view each time it loads or a save changes it, for a page that sums it up elsewhere too. */
  onView?: (view: RegisterView | null) => void;
}) {
  const r = useAgentRegister(fleetId, agentId);
  useEffect(() => { onView?.(r.view); }, [r.view, onView]);
  const owner = !!r.view?.ok && r.view.role === 'owner';
  const footprint = useFootprint(fleetId, agentId, undefined, undefined, !owner);
  const toolNames = footprint.load.kind === 'ok' ? footprint.load.footprint.tools.map((t) => t.name) : undefined;
  return <RegisterPanelView view={r.view} agentId={agentId} fleetId={fleetId} toolNames={toolNames} onSaved={r.set} onRetry={() => void r.reload()} />;
}
