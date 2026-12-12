'use client';

// Agent page › Hosting and platform (org console P4, spec Rev 2 section 5.3): two
// answers from the fleet's owner, shown as "Told" on the org console. Owner
// only: the server checks it on every call (agent-setup-actions), and for
// anyone else the panel isn't shown.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button, Panel, Tag, TextInput } from '@whiteroom/ui';
import { loadAgentSetup, saveAgentSetup, type SetupSave, type SetupView } from '@/lib/agent-setup-actions';
import type { RegisterView } from '@/lib/agent-register-actions';
import { checkSetup, NOTE_MAX, PLATFORMS, PLATFORM_LABEL, RUNS_ON, RUNS_ON_LABEL, type AgentSetup, type Platform, type RunsOn } from '@/lib/agent-setup';

type Deps = { load: typeof loadAgentSetup; save: typeof saveAgentSetup };
const DEPS: Deps = { load: loadAgentSetup, save: saveAgentSetup };
const EMPTY: AgentSetup = { runsOn: null, platform: null, note: null };
const cap = { margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' } as const;
const labelStyle = { fontSize: 'var(--fs-sm)', fontWeight: 600 } as const;

/**
 * Whether the agent page asks for this panel, from the register's answer:
 * only when the viewer may be the fleet's owner, so a reviewer or anyone else
 * costs no second owner check. Nothing until the register has answered.
 */
export function setupAskable(register: RegisterView | null): boolean {
  if (!register) return false;
  return register.ok ? register.role === 'owner' : register.kind !== 'hidden';
}

/** Loads the owner's answer for one agent, then shows the form. A reply for another agent (after a switch) is dropped. */
export function AgentSetupPanel({ fleetId, agentId, deps = DEPS }: { fleetId: string; agentId: string; deps?: Deps }) {
  const key = `${fleetId}/${agentId}`;
  const [state, setState] = useState<{ key: string; view: SetupView } | null>(null);
  const current = useRef(key);
  current.current = key;
  useEffect(() => {
    const asked = key;
    deps.load(fleetId, agentId)
      .catch((): SetupView => ({ ok: false, kind: 'error', error: 'Couldn’t load hosting and platform. Try again.' }))
      .then((view) => { if (current.current === asked) setState({ key: asked, view }); });
  }, [fleetId, agentId, key, deps]);
  const view = state?.key === key ? state.view : null;
  return <SetupPanelView view={view} fleetId={fleetId} agentId={agentId} save={deps.save} />;
}

/** The form for a loaded view; nothing while it loads or for a viewer who isn't the owner. */
export function SetupPanelView({ view, fleetId, agentId, save }: { view: SetupView | null; fleetId: string; agentId: string; save: Deps['save'] }) {
  const ids = { runsOn: useId(), platform: useId(), note: useId() };
  const saved = view?.ok ? view.setup ?? EMPTY : EMPTY;
  const [draft, setDraft] = useState<AgentSetup | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [after, setAfter] = useState<AgentSetup | null>(null);
  const pick = useCallback((patch: Partial<AgentSetup>) => { setNote(null); setDraft((d) => ({ ...(d ?? after ?? saved), ...patch })); }, [after, saved]);
  if (!view || (!view.ok && view.kind === 'hidden')) return null;
  if (!view.ok) return <Panel title="Hosting and platform"><p role="alert" style={{ ...cap, color: 'var(--bad)' }}>{view.error}</p></Panel>;

  const shown = draft ?? after ?? saved;
  // Save only when the answer, as it would be stored, differs from the one on record.
  const stored = (v: AgentSetup) => { const c = checkSetup(v); return c.ok ? JSON.stringify(c.setup) : null; };
  const changed = !!draft && stored(draft) !== stored(after ?? saved);
  const other = shown.runsOn === 'other' || shown.platform === 'other';
  const onSave = async () => {
    if (!draft || !changed) return;
    setBusy(true);
    const res: SetupSave = await save(fleetId, agentId, draft).catch(() => ({ ok: false as const, error: 'Couldn’t save. Try again.' }));
    setBusy(false);
    if (!res.ok) { setNote({ ok: false, text: res.error }); return; }
    setAfter(res.setup ?? EMPTY);
    setDraft(null);
    setNote({ ok: true, text: 'Saved.' });
  };

  return (
    <Panel title="Hosting and platform" actions={<Tag tone="muted">You told us</Tag>}>
      <div style={{ display: 'grid', gap: 12 }} data-setup="edit">
        <p style={cap}>Your organization&apos;s owners and admins see this on the org console. WhiteRoom doesn&apos;t check it.</p>
        <label htmlFor={ids.runsOn} style={{ display: 'grid', gap: 4 }}>
          <span style={labelStyle}>Agent runs on</span>
          <select id={ids.runsOn} className="wr-input" value={shown.runsOn ?? ''} disabled={busy} onChange={(e) => pick({ runsOn: (e.target.value || null) as RunsOn | null })}>
            <option value="">Not told yet</option>
            {RUNS_ON.map((v) => <option key={v} value={v}>{RUNS_ON_LABEL[v]}</option>)}
          </select>
        </label>
        <label htmlFor={ids.platform} style={{ display: 'grid', gap: 4 }}>
          <span style={labelStyle}>Platform it&apos;s run from</span>
          <select id={ids.platform} className="wr-input" value={shown.platform ?? ''} disabled={busy} onChange={(e) => pick({ platform: (e.target.value || null) as Platform | null })}>
            <option value="">Not told yet</option>
            {PLATFORMS.map((v) => <option key={v} value={v}>{PLATFORM_LABEL[v]}</option>)}
          </select>
        </label>
        {other && (
          <div style={{ display: 'grid', gap: 4 }}>
            <label htmlFor={ids.note} style={labelStyle}>What &ldquo;Other&rdquo; is</label>
            <TextInput id={ids.note} ariaLabel="What Other is" value={shown.note ?? ''} maxLength={NOTE_MAX} disabled={busy} onChange={(v) => pick({ note: v })} placeholder="e.g. Snowflake" className="w-full" />
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <Button disabled={!changed} busy={busy} busyLabel="Saving…" onClick={() => void onSave()}>Save</Button>
          {note && <span role="status" style={{ ...cap, color: note.ok ? 'var(--ok)' : 'var(--bad)' }}>{note.text}</span>}
        </div>
      </div>
    </Panel>
  );
}
