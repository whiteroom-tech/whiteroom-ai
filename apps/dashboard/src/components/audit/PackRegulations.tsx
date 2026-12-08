'use client';

// "Regulations in this pack" on Compliance checks, a closed row: each source
// the pack cites, in full, where it applies, and the rows that cite it (one
// click away). And RelatesTo: a review row's citations, whose sources' full names
// and places show on hover or keyboard focus. Only the engine's
// pack_status reply. When it says where agents operate (regulations by agent
// spec 7.2, 7.3), each source also says how many agents it applies to or the
// day it starts, and a citation that doesn't apply to the agent is dimmed and
// says why in words. Those are the engine's answers to what the owner set.

import { Fragment, useId, useState } from 'react';
import { Hint } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { focusLinkTarget, questionTileId, refText } from '@/lib/packs';
import { citedBy, NOT_CITED, packRegulations, sourceDetail, WHERE_NOT_STATED } from '@/lib/pack-regulations';
import { answerWords, appliesTo, sourceApplies, sourceFrom } from '@/lib/where';
import type { AgentWhere, PackCheckResult, PackRef, PackSource, WhereSummary } from '@/lib/whiteroom/types';
import css from './pack-regulations.module.css';

/** The quiet line under the list. */
export const REGULATIONS_NOTE = 'Every row applies to every agent. Which regulations apply to which agents isn’t set yet.';
/** Under the list when the fleet has picked its lines. */
export const listedForNote = (lines: string) => `Listed for: ${lines}.`;
/** The same line once the rules for each agent's work are shown under its name. */
export const REGULATIONS_NOTE_BY_AGENT = 'Every row applies to every agent. The rules that relate to each agent’s work are under its name above.';
/** In place of REGULATIONS_NOTE_BY_AGENT once the reply says where agents operate: the list then says which agents each regulation applies to, so "every agent" is left off. */
export const REGULATIONS_NOTE_BY_AGENT_WHERE = 'The rules that relate to each agent’s work are under its name above.';
/** Under the list with the per-source counts. */
export const REGULATIONS_NOTE_WHERE = 'Counts use where you told us each agent operates. An agent with no place set counts for every regulation. WhiteRoom doesn’t decide which laws apply.';

export function PackRegulations({ sources, checks, questions, byAgent = false, listedFor = null, whereAsOf = null, whereSummary = null }: {
  sources: Record<string, PackSource>;
  /** The engine's day and counts for where agents operate. Without the day (an older engine) the list is as it was. */
  whereAsOf?: string | null;
  whereSummary?: WhereSummary | null;
  /** The lines the fleet writes, as words, when it has picked some: the list is only theirs. */
  listedFor?: string | null;
  /** The agents table shows the rules for each agent's work. */
  byAgent?: boolean;
  checks: Pick<PackCheckResult, 'id' | 'label' | 'question' | 'refs'>[];
  /** The questions that have a tile on the page: a row under one links to it. */
  questions: string[];
}) {
  const list = packRegulations(sources, checks);
  const [rowOpen, setRowOpen] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const base = useId();
  if (list.length === 0) return null;
  const toggle = (key: string) => setOpen((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const cited = list.filter((r) => r.checks.length > 0).length;
  return (
    <Disclosure id="pack-regulations" title="Regulations in this pack" summary={`${list.length} listed · ${cited} cited by a row`} open={rowOpen} onToggle={() => setRowOpen((o) => !o)}>
      <ul className={css.list} data-pack-regulations>
        {list.map((r, i) => {
          const id = `${base}-${i}`;
          const shown = open.has(r.key);
          // Not in force yet: the day, never a count of agents it applies to.
          const reach = whereAsOf && r.listed ? sourceFrom(sources[r.key], whereAsOf) ?? appliesTo(whereSummary, r.key) : null;
          return (
            <li key={r.key} className={css.row} data-regulation={r.key}>
              <span className={css.what}>
                <strong className={r.listed ? css.name : `${css.name} ${css.key}`}>{r.name}</strong>
                <span className={css.where}>{r.where ?? WHERE_NOT_STATED}</span>
                {reach && <span className={css.where} data-source-reach={r.key}>{reach}</span>}
              </span>
              {r.checks.length === 0 ? <span className={css.none}>{NOT_CITED}</span> : (
                <button type="button" className={css.toggle} aria-expanded={shown} aria-controls={id} onClick={() => toggle(r.key)}>
                  <span className={css.chev} aria-hidden="true">›</span>{citedBy(r.checks.length)}
                </button>
              )}
              {r.checks.length > 0 && (
                <ul id={id} className={css.checks} hidden={!shown}>
                  {/* Only while open: closed, the row labels aren't on the page. */}
                  {shown && r.checks.map((c) => (
                    <li key={c.id}>
                      {c.question !== null && questions.includes(c.question) ? <a href={`#${questionTileId(c.question)}`} className="wr-link" onClick={focusLinkTarget}>{c.label}</a> : c.label}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {!whereAsOf && <p className={css.note}>{byAgent ? REGULATIONS_NOTE_BY_AGENT : REGULATIONS_NOTE}</p>}
      {whereAsOf && byAgent && <p className={css.note}>{REGULATIONS_NOTE_BY_AGENT_WHERE}</p>}
      {whereAsOf && <p className={css.note} data-where-note>{REGULATIONS_NOTE_WHERE}</p>}
      {listedFor && <p className={css.note} data-listed-for>{listedForNote(listedFor)}</p>}
    </Disclosure>
  );
}

/**
 * A review row's "Relates to" line: the same words, one tab stop, and on
 * hover or focus the shared Hint bubble names each cited source in full with
 * where it applies, one per line. A key the pack doesn't list gets no line;
 * with none listed, the line is plain text. `where`: the agent's answer from
 * the engine; a citation that doesn't apply to it is dimmed and says why in
 * words, never removed.
 */
export function RelatesTo({ sources, refs, where = null }: { sources: Record<string, PackSource>; refs: PackRef[]; where?: AgentWhere | null }) {
  const parts = refs.map((r) => ({ text: `${refText(sources, r)}${r.note ? ` (${r.note})` : ''}`, why: answerWords(sourceApplies(where, r.source)) }));
  const words = parts.map((p) => (p.why ? `${p.text} (${p.why})` : p.text)).join(' · ');
  const cited = parts.some((p) => p.why)
    ? parts.map((p, i) => <Fragment key={i}>{i > 0 && ' · '}{p.why ? <span className={css.off} data-cite-off>{p.text} ({p.why})</span> : p.text}</Fragment>)
    : words;
  const lines = [...new Set(refs.map((r) => r.source))].map((k) => sourceDetail(sources, k)).filter((d): d is string => d !== null);
  if (lines.length === 0) return <>Relates to {cited}</>;
  return <>Relates to <Hint text={lines.join(' ')} lines={lines} label={`Relates to ${words}. ${lines.join('. ')}`} className={css.cite}>{cited}</Hint></>;
}
