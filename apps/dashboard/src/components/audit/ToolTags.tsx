'use client';

// Industry checks › Tools that need a person (build spec Rev 9). A fleet
// setting: the tools the owner's own policy says an agent must not run. The
// editor lists the fleet's tools from tools_seen and takes a typed name (up
// to 128 characters). Each save sends the list's version; when someone else
// changed it, the list is read again and the editor says so. Tagging a tool
// blocks nothing: "Draft a Block tools rule" opens a draft, and a rule is
// made only when the owner confirms it, in Watch. A closed row on the page
// (dashboard polish spec §5.3): its two actions sit in the header, and using
// one opens it.

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Banner, Button, FONT_MONO, SegmentedControl } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { useRowOpen } from '@/hooks/useRowOpen';
import { GroupPicker } from '@/app/(citadel)/controls/_components/pickers';
import {
  changeFailureText, governanceCreateRule, governanceList, TOOL_NAME_MAX, toolsSeen, toolTagsGet, toolTagsSet,
} from '@/lib/whiteroom/client';
import type { GovernanceRule, ToolTagsSetResult } from '@/lib/whiteroom/types';
import { NEEDS_PERSON, TOOLS_ROW_ID } from '@/lib/packs';
import { counted } from '@/lib/format';
import { MODE_LABEL } from '@/lib/vocab';
import { ROUTES } from '@/lib/routes';

type Note = { ok: boolean; text: string };
type Loaded = { tools: string[]; version: number; seen: string[] };

export interface ToolTagDeps {
  get: typeof toolTagsGet;
  set: typeof toolTagsSet;
  seen: typeof toolsSeen;
}
const DEFAULT_DEPS: ToolTagDeps = { get: toolTagsGet, set: toolTagsSet, seen: toolsSeen };

/** The tag's list and the fleet's tools. A failed tools_seen read leaves the menu empty; typing still works. */
export async function readToolTags(fleetId: string, deps: ToolTagDeps = DEFAULT_DEPS): Promise<Loaded> {
  const [tags, seen] = await Promise.all([deps.get(fleetId), deps.seen(fleetId).catch(() => [] as string[])]);
  const list = tags.tags.find((t) => t.tag === NEEDS_PERSON);
  return { tools: list?.tools ?? [], version: list?.version ?? 0, seen };
}

/**
 * A save. Stale (someone else saved since): the list is read again and the
 * note says so; nothing of theirs is overwritten. `loaded`: what to show next,
 * or null to keep the editor as it is (a failure).
 */
export async function saveToolTags(
  fleetId: string, tools: string[], baseVersion: number, deps: ToolTagDeps = DEFAULT_DEPS, seen: string[] = [],
): Promise<{ loaded: Loaded | null; note: Note }> {
  let res: ToolTagsSetResult;
  try {
    res = await deps.set(fleetId, NEEDS_PERSON, tools, baseVersion);
  } catch (e) {
    return { loaded: null, note: { ok: false, text: changeFailureText(e, 'Couldn’t save the list. Nothing changed. Try again.') } };
  }
  if (res.kind === 'saved') return { loaded: null, note: { ok: true, text: 'Saved.' } };
  const reread = await readToolTags(fleetId, deps).catch(() => null);
  // The re-read failed: their list from the 409, and the tools menu as it was.
  const theirs = reread ?? { tools: res.tools, version: res.version, seen };
  return { loaded: theirs, note: { ok: false, text: 'Someone else changed this list, so it was loaded again. Your changes weren’t saved. Make them again and save.' } };
}

export function ToolTags({ fleetId, agents, deps = DEFAULT_DEPS, onSaved, preview }: {
  fleetId: string;
  /** The agents a Block tools rule for all agents would cover, as the engine listed them. */
  agents: string[];
  deps?: ToolTagDeps;
  /** After a save that changed the list: the checks are read again. */
  onSaved?: () => void;
  /** Sample data for /dev: nothing is fetched or saved. */
  preview?: Loaded;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(preview ?? null);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [drafting, setDrafting] = useState(false);
  // A gap's "See the tools" link (#tools-person-button) opens it.
  const [open, toggleOpen, setOpen] = useRowOpen([`${TOOLS_ROW_ID}-button`]);
  const current = useRef(fleetId);
  current.current = fleetId;

  const load = useCallback(async () => {
    if (preview) return;
    const asked = fleetId;
    setFailed(false);
    try {
      const l = await readToolTags(asked, deps);
      if (current.current === asked) setLoaded(l);
    } catch {
      if (current.current === asked) setFailed(true);
    }
  }, [fleetId, deps, preview]);

  useEffect(() => {
    // Another fleet: nothing of the last one's shows while its own read is out.
    if (!preview) setLoaded(null);
    setDraft(null); setNote(null); setSaving(false); setDrafting(false);
    void load();
  }, [load, preview]);

  async function save() {
    if (!loaded || !draft || saving) return;
    const asked = fleetId;
    setSaving(true);
    setNote(null);
    const got = await saveToolTags(asked, draft, loaded.version, deps, loaded.seen);
    if (current.current !== asked) return;
    setSaving(false);
    setNote(got.note);
    if (got.loaded) { setLoaded(got.loaded); setDraft(null); return; }
    if (got.note.ok) {
      setDraft(null);
      await load();
      onSaved?.();
    }
  }

  const tools = draft ?? loaded?.tools ?? [];
  const editing = draft !== null;
  const groups = loaded?.seen.length ? [{ label: 'Seen on your agents', options: loaded.seen.map((t) => ({ id: t, label: t })) }] : [];
  const idle = !!loaded && !editing && !drafting;
  // A save that failed is said on the closed row too, in its red.
  const bad = failed ? COULD_NOT_LOAD : note && !note.ok ? note.text : null;
  // An edit or a draft under way is said on the closed row too: its Save and Cancel are inside.
  const underWay = editing ? 'Editing, not saved yet.' : drafting ? 'Drafting a Block tools rule.' : null;
  const summary = bad ?? underWay ?? (!loaded ? 'Loading…'
    : `${loaded.tools.length ? `${counted(loaded.tools.length, 'tool')} tagged` : 'No tools tagged yet'}. ${TAGGING_NOTE}`);

  return (
    <Disclosure id={TOOLS_ROW_ID} title="Tools that need a person" summary={summary} tone={bad ? 'bad' : underWay ? 'warn' : undefined} open={open} onToggle={toggleOpen}
      actions={failed ? <Button size={28} onClick={() => void load()}>Try again</Button> : idle && <>
        <Button size={28} onClick={() => { setDraft(loaded.tools); setNote(null); setOpen(true); }}>Edit tools</Button>
        {loaded.tools.length > 0 && <Button size={28} onClick={() => { setDrafting(true); setOpen(true); }}>Draft a Block tools rule</Button>}
      </>}>
      <div style={{ display: 'grid', gap: 10 }}>
        <p className="wr-agent-cap" style={{ margin: 0 }}>The tools your own policy says an agent must not run. You choose them. {TAGGING_NOTE}</p>
        {failed ? <Banner variant="error">{COULD_NOT_LOAD}</Banner> : !loaded ? <p className="wr-agent-cap" style={{ margin: 0 }}>Loading…</p> : editing ? (
          <>
            <GroupPicker values={tools} onChange={setDraft} groups={groups} addLabel="+ Add tool" ariaLabel="Add a tool that needs a person"
              chooseLabel={groups.length ? 'Choose a tool…' : undefined} otherLabel="Other (type tool name)…" placeholder="tool name" maxLength={TOOL_NAME_MAX} />
            <p className="wr-agent-cap" style={{ margin: 0 }}>Names match exactly, capital letters included.</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button variant="primary" size={32} busy={saving} busyLabel="Saving…" onClick={() => void save()}>Save</Button>
              <Button variant="ghost" size={32} disabled={saving} onClick={() => setDraft(null)}>Cancel</Button>
            </div>
          </>
        ) : tools.length ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {tools.map((t) => <code key={t} style={CODE}>{t}</code>)}
          </div>
        ) : <p style={{ margin: 0, fontSize: 'var(--fs-sm)' }}>No tools tagged yet.</p>}
        {note && <p role="status" style={{ margin: 0, fontSize: 'var(--fs-sm)', color: note.ok ? 'var(--ok)' : 'var(--bad)' }}>{note.text}</p>}
        {loaded && drafting && !editing && (
          <BlockToolsDraft fleetId={fleetId} tools={loaded.tools} agents={agents} onClose={() => setDrafting(false)} />
        )}
      </div>
    </Disclosure>
  );
}

const COULD_NOT_LOAD = 'Couldn’t load the list.';
const TAGGING_NOTE = 'Tagging a tool blocks nothing on its own.';
const CODE = { fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', background: 'var(--sunk)', border: '1px solid var(--line)', borderRadius: 4, padding: '2px 8px', overflowWrap: 'anywhere' } as const;

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((t) => b.includes(t));

export interface DraftDeps {
  list: () => Promise<GovernanceRule[]>;
  create: (input: { ruleType: 'tool_list'; mode: 'watch'; response: 'block'; params: { blockedTools: string[] }; appliesTo: 'all' }) => Promise<{ rule: GovernanceRule }>;
}

export type DraftResult =
  | { ok: true; ruleId: string; existing: boolean; watching: boolean }
  /** A Block tools rule with exactly these tools exists but doesn't count; nothing new was made. */
  | { ok: false; ruleId: string; why: string }
  | { ok: false };

/** Why a Block tools rule with the right tools still doesn't cover them, or null when it does (Watch counts: it is the draft's own mode). */
export function whyNotCovering(r: GovernanceRule): string | null {
  if (r.mode === 'off') return 'is Off';
  if (((r.params as { targets?: string[] }).targets?.length ?? 0) > 0) return 'has targets';
  if ((r.response ?? 'block') !== 'block') return 'doesn’t block';
  return null;
}

/**
 * Makes the drafted Block tools rule, in Watch, for all agents, with exactly
 * `tools`. The fleet's rules are read before every try, a retry included: a
 * Block tools rule for all agents with exactly these tools is the result (one
 * an earlier try made while its answer was lost counts), and no second one is
 * made. One that doesn't count (Off, targets, not blocking) is named instead
 * of being duplicated. When the rules can't be read, nothing is made, since a
 * duplicate couldn't be ruled out.
 */
export async function addBlockToolsRule(deps: DraftDeps, tools: string[]): Promise<DraftResult> {
  try {
    const rules = await deps.list();
    const same = rules.filter((r) => r.ruleType === 'tool_list' && r.appliesTo === 'all'
      && sameSet((r.params as { blockedTools?: string[] }).blockedTools ?? [], tools));
    const covering = same.find((r) => whyNotCovering(r) === null);
    if (covering) return { ok: true, ruleId: covering.id, existing: true, watching: covering.mode === 'watch' };
    if (same.length) return { ok: false, ruleId: same[0].id, why: whyNotCovering(same[0])! };
    const { rule } = await deps.create({ ruleType: 'tool_list', mode: 'watch', response: 'block', params: { blockedTools: [...tools] }, appliesTo: 'all' });
    return { ok: true, ruleId: rule.id, existing: false, watching: true };
  } catch {
    return { ok: false };
  }
}

/** The draft: the exact tagged tools and the agents the rule would cover. Nothing is made until Add in Watch. */
export function BlockToolsDraft({ fleetId, tools, agents, onClose, deps }: {
  fleetId: string; tools: string[]; agents: string[]; onClose: () => void; deps?: DraftDeps;
}) {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [blockedBy, setBlockedBy] = useState<{ ruleId: string; why: string } | null>(null);
  // The list as the draft opened: a later edit can't change what is confirmed.
  const [shown] = useState(() => [...tools]);
  const d: DraftDeps = deps ?? {
    list: async () => (await governanceList(fleetId)).rules,
    create: (input) => governanceCreateRule(fleetId, input),
  };

  async function add() {
    if (saving) return;
    setSaving(true);
    setFailure(null);
    const res = await addBlockToolsRule(d, shown);
    setSaving(false);
    if (!res.ok) {
      if ('why' in res) { setBlockedBy({ ruleId: res.ruleId, why: res.why }); return; }
      setFailure('Couldn’t confirm the rule was added. Try again; it won’t add a second one.');
      return;
    }
    setDone(!res.existing
      ? 'Block tools rule added in Watch for all agents. It stops nothing yet. Switch it to Enforce on Controls when you’re ready.'
      : res.watching
        ? 'A Block tools rule with exactly these tools is already on for all agents, in Watch. It records what it would stop and blocks nothing yet, so no new rule was added. Switch it to Enforce on Controls when you’re ready.'
        : 'A Block tools rule with exactly these tools already blocks them for all agents, so no new rule was added.');
  }

  if (blockedBy) {
    return (
      <div role="status" style={{ display: 'grid', gap: 8, fontSize: 'var(--fs-sm)' }}>
        <span>A Block tools rule for all agents with exactly these tools already exists, but it {blockedBy.why}, so it doesn’t cover them. No second rule was added. Change that rule on Controls.</span>
        <span style={{ display: 'flex', gap: 12 }}><Link href={`${ROUTES.controls}?rule=${encodeURIComponent(blockedBy.ruleId)}`} className="wr-link">Open the rule on Controls &rarr;</Link><button type="button" className="dx-link" onClick={onClose}>Close</button></span>
      </div>
    );
  }
  if (done) {
    return (
      <div role="status" style={{ display: 'grid', gap: 8, fontSize: 'var(--fs-sm)' }}>
        <span>{done}</span>
        <span style={{ display: 'flex', gap: 12 }}><Link href={ROUTES.controls} className="wr-link">Open Controls &rarr;</Link><button type="button" className="dx-link" onClick={onClose}>Close</button></span>
      </div>
    );
  }

  return (
    <section aria-label="Draft a Block tools rule" style={{ display: 'grid', gap: 10, border: '1px solid var(--line)', borderRadius: 10, padding: '12px 14px', background: 'var(--sunk)' }}>
      <strong style={{ fontSize: 'var(--fs-md)' }}>Draft: Block tools rule</strong>
      <p style={{ margin: 0, fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Nothing is added until you confirm. It starts in Watch, which records what it would have stopped and blocks nothing.</p>
      <dl style={{ display: 'grid', gridTemplateColumns: '110px minmax(0,1fr)', gap: '8px 12px', margin: 0, fontSize: 'var(--fs-sm)' }}>
        <dt style={{ color: 'var(--tx2)' }}>Tools</dt>
        <dd style={{ margin: 0, display: 'flex', flexWrap: 'wrap', gap: 6 }}>{shown.map((t) => <code key={t} style={CODE}>{t}</code>)}</dd>
        <dt style={{ color: 'var(--tx2)' }}>Applies to</dt>
        <dd style={{ margin: 0 }}>
          All agents{agents.length ? <>, now <span style={{ fontFamily: FONT_MONO, overflowWrap: 'anywhere' }}>{agents.slice(0, 10).join(', ')}</span>{agents.length > 10 ? ` and ${agents.length - 10} more` : ''}</> : ''}, and any added later.
        </dd>
        <dt style={{ color: 'var(--tx2)' }}>Mode</dt>
        <dd style={{ margin: 0 }}>
          <SegmentedControl<'watch' | 'enforce'> label="Mode" value="watch" onChange={() => {}} options={[
            { value: 'watch', label: MODE_LABEL.watch },
            { value: 'enforce', label: MODE_LABEL.enforce, disabled: true, title: 'A drafted rule starts in Watch.' },
          ]} />
        </dd>
      </dl>
      {failure && <div role="alert" style={{ fontSize: 'var(--fs-sm)', background: 'var(--bad-bg)', border: '1px solid var(--bad)', borderRadius: 8, padding: '8px 12px' }}>{failure}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button variant="primary" size={32} busy={saving} busyLabel="Adding…" onClick={() => void add()}>{failure ? 'Try again' : 'Add in Watch'}</Button>
        <Button variant="ghost" size={32} disabled={saving} onClick={onClose}>Cancel</Button>
      </div>
    </section>
  );
}
