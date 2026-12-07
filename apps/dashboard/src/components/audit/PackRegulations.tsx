'use client';

// "Regulations in this pack" on Compliance checks, a closed row: each source
// the pack cites, in full, where it applies, and the rows that cite it (one
// click away). And RelatesTo: a review row's citations, whose sources' full names
// and places show on hover or keyboard focus. Only the engine's
// pack_status reply: no claim about which agents a regulation applies to.

import { useId, useState } from 'react';
import { Hint } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { focusLinkTarget, questionTileId, refText } from '@/lib/packs';
import { citedBy, NOT_CITED, packRegulations, sourceDetail, WHERE_NOT_STATED } from '@/lib/pack-regulations';
import type { PackCheckResult, PackRef, PackSource } from '@/lib/whiteroom/types';
import css from './pack-regulations.module.css';

/** The quiet line under the list. */
export const REGULATIONS_NOTE = 'Every row applies to every agent. Which regulations apply to which agents isn’t set yet.';
/** Under the list when the fleet has picked its lines. */
export const listedForNote = (lines: string) => `Listed for: ${lines}.`;
/** The same line once the rules for each agent's work are shown under its name. */
export const REGULATIONS_NOTE_BY_AGENT = 'Every row applies to every agent. The rules that relate to each agent’s work are under its name above.';

export function PackRegulations({ sources, checks, questions, byAgent = false, listedFor = null }: {
  sources: Record<string, PackSource>;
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
          return (
            <li key={r.key} className={css.row} data-regulation={r.key}>
              <span className={css.what}>
                <strong className={r.listed ? css.name : `${css.name} ${css.key}`}>{r.name}</strong>
                <span className={css.where}>{r.where ?? WHERE_NOT_STATED}</span>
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
      <p className={css.note}>{byAgent ? REGULATIONS_NOTE_BY_AGENT : REGULATIONS_NOTE}</p>
      {listedFor && <p className={css.note} data-listed-for>{listedForNote(listedFor)}</p>}
    </Disclosure>
  );
}

/**
 * A review row's "Relates to" line: the same words, one tab stop, and on
 * hover or focus the shared Hint bubble names each cited source in full with
 * where it applies, one per line. A key the pack doesn't list gets no line;
 * with none listed, the line is plain text.
 */
export function RelatesTo({ sources, refs }: { sources: Record<string, PackSource>; refs: PackRef[] }) {
  const cited = refs.map((r) => `${refText(sources, r)}${r.note ? ` (${r.note})` : ''}`).join(' · ');
  const lines = [...new Set(refs.map((r) => r.source))].map((k) => sourceDetail(sources, k)).filter((d): d is string => d !== null);
  if (lines.length === 0) return <>Relates to {cited}</>;
  return <>Relates to <Hint text={lines.join(' ')} lines={lines} label={`Relates to ${cited}. ${lines.join('. ')}`} className={css.cite}>{cited}</Hint></>;
}
