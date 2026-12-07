'use client';

// "Tools asked for" on Data and Risk (UX spec D4): one bar per tool the agent
// asked to run, from the same footprint read as the block below it. The bar
// is how often it was asked for; the words beside it say what guards it. The
// footprint's own notices (incomplete, cut, rules off) stay in FootprintSection.

import { Legend, MeterBar, Skeleton, Tag } from '@whiteroom/ui';
import { count, TAG_LABEL, type FootprintLoad } from '@/lib/footprint';
import { elsewhereLine } from '@/lib/suggested-risk';
import type { AgentFootprint, FootprintGuard } from '@/lib/whiteroom/types';
import styles from './data-risk.module.css';

/** The guard words beside a bar. A tag is never one of them. */
const GUARD_WORD: Record<FootprintGuard, string> = { blocked: 'Blocked', send_limited: 'Send limited' };
export const NO_GUARD = 'No guard';
/** What a bar counts, under the heading. */
export const TOOLS_CAPTION = 'Each bar is how many calls the model asked to run that tool. The colour shows whether a rule guards it.';

/** The tools the agent asked for, most asked for first. */
export function toolsAskedFor(f: AgentFootprint): AgentFootprint['tools'] {
  return f.tools.filter((t) => t.requested > 0).sort((a, b) => b.requested - a.requested || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function guardWords(guards: readonly FootprintGuard[]): string {
  return guards.length ? guards.map((g) => GUARD_WORD[g]).join(' · ') : NO_GUARD;
}

export function ToolsAskedFor({ load, role }: { load: FootprintLoad; role: 'owner' | 'reviewer' }) {
  // An error shows once, in the footprint block below; hidden shows nothing.
  if (load.kind === 'error' || load.kind === 'hidden') return null;
  if (load.kind === 'loading') {
    return (
      <div role="status" aria-busy="true" aria-label="Loading the tools asked for" data-tools-asked="loading" style={{ display: 'grid', gap: 10 }}>
        <Skeleton width="45%" height={14} />
        {[0, 1, 2].map((i) => <Skeleton key={i} height={12} />)}
      </div>
    );
  }
  const f = load.footprint;
  const tools = toolsAskedFor(f);
  const max = tools[0]?.requested ?? 0;
  const elsewhere = elsewhereLine(f, role);
  return (
    <div data-tools-asked style={{ display: 'grid', gap: 12 }}>
      <div className={styles.toolsHead}>
        <h3 style={{ margin: 0, fontSize: 'var(--fs-md)', fontWeight: 600 }}>Tools asked for · last {f.window.days} days</h3>
        {tools.length > 0 && <Legend items={[{ label: 'Guarded', token: 'chart-1' }, { label: NO_GUARD, token: 'chart-2' }]} />}
      </div>
      {tools.length > 0 && <p className={styles.note} data-tools-caption>{TOOLS_CAPTION}</p>}
      {tools.length === 0 ? <p className={styles.note}>No tools asked for.</p> : (
        <ul className={styles.tools}>
          {tools.map((t) => {
            const guarded = t.guards.length > 0;
            return (
              <li key={t.name} className={styles.tool} data-tool={t.name} data-requested={t.requested}>
                <span className={styles.toolName}>{t.name}</span>
                <span className={styles.toolBar}>
                  <MeterBar value={t.requested} max={max} token={guarded ? 'chart-1' : 'chart-2'} interactive={false}
                    label={`${t.name}, asked for ${count(t.requested)} ${t.requested === 1 ? 'time' : 'times'}, ${guardWords(t.guards).toLowerCase()}`} />
                </span>
                <span className={styles.toolCount}>{count(t.requested)}</span>
                <span className={styles.toolGuard}>
                  <span>{guardWords(t.guards)}</span>
                  {t.tags.map((tag) => <Tag key={tag} tone="muted">{TAG_LABEL[tag]}</Tag>)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {elsewhere && <p className={styles.note} data-elsewhere>{elsewhere}</p>}
    </div>
  );
}
