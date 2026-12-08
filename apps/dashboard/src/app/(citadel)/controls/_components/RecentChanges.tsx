'use client';

// The page's Recent changes: the newest entries of the change log, with
// changes next to each other to the same rule folded behind "N earlier
// changes to {rule}". Display only: every entry keeps its own time, who made
// it and its own Undo, which acts on that entry alone. There is no Undo for a
// group.

import { useState } from 'react';
import { HistoryLine } from './HistoryLine';
import type { ControlActor } from '@/lib/control-actors';
import { changeGroups } from '@/lib/controls-view';
import { RULE_LABELS } from '@/lib/governance';
import type { Undo } from '@/lib/rule-history';
import type { GovernanceHistoryEntry } from '@/lib/whiteroom/types';
import css from './settings.module.css';

export function RecentChanges({ entries, actors, undoOf, onUndo, busy }: {
  /** The entries to show, newest first (the page's newest six). */
  entries: readonly GovernanceHistoryEntry[];
  actors: ControlActor[];
  undoOf: (entry: GovernanceHistoryEntry) => Undo | null;
  onUndo: (u: Undo, entryId: string) => void;
  busy: boolean;
}) {
  // Open groups, by the id of the entry they sit under. A new change to the rule makes a new group, closed.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string) => setOpen((cur) => { const next = new Set(cur); if (!next.delete(id)) next.add(id); return next; });
  const line = (h: GovernanceHistoryEntry) => <HistoryLine key={h.id} entry={h} actors={actors} withRule compact undo={undoOf(h)} onUndo={onUndo} busy={busy} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <p className="gov-eyebrow">Recent changes</p>
      {changeGroups(entries).map(({ first, earlier }) => {
        if (earlier.length === 0) return line(first);
        const shown = open.has(first.id);
        const n = earlier.length;
        return (
          <div key={first.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {line(first)}
            <button type="button" className={css.more} aria-expanded={shown} aria-controls={`ctl-earlier-${first.id}`} onClick={() => toggle(first.id)}>
              {n} earlier {n === 1 ? 'change' : 'changes'} to {RULE_LABELS[first.ruleType] ?? 'this rule'}
            </button>
            <div id={`ctl-earlier-${first.id}`} className={css.earlier} hidden={!shown}>{shown && earlier.map(line)}</div>
          </div>
        );
      })}
    </div>
  );
}
