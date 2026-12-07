'use client';

import { useEffect, useMemo, useState } from 'react';
import { chartColor, useChartPoints } from '@whiteroom/ui';
import { healthHistory, type HealthHistoryEvent } from '@/lib/whiteroom/client';
import { fetchControlActors, type ControlActor } from '@/lib/control-actors';
import { formatDayKey, formatInZone } from '@/lib/zone-time';
import { fmtTime, plural } from '@/lib/format';
import { checkName, EVENT_LABEL, historyDays, whoActed } from '@/lib/health-history';
import { HISTORY_PAINT, HISTORY_TONE_WORD, historyStrip, latestHistoryDay, type HistoryCell } from '@/lib/agent-page';
import { useTableView } from '@/components/agent/Disclosure';
import css from './agent-page.module.css';

/** Days the strip covers, and the entries Table view lists. */
const DAYS = 30;
const SHOWN = 10;

const shortDay = (day: string) => formatDayKey(day, { month: 'short', day: 'numeric' });

/**
 * Agent detail › Health history (Agent Health item 9): what the health checks
 * found for this agent in the last 30 days and what was done about it, as a
 * strip with a mark on each day something happened. The picked day's entries
 * are written under it (the latest marked day to start with); Table view is
 * the list, newest first. Hidden while loading, on engines without it and
 * when the read fails (it's extra, not the page). With nothing in 30 days it
 * says so once a health check has looked at the agent (`checked`), and is
 * hidden before that. A problem that is open now (`open`) with no entry in
 * these 30 days (found earlier, or before history was kept) is named as still
 * open: the card never says "No problems" over an open one.
 */
export function HealthHistory({ fleetId, agentId, authKey, preview, checked = false, open = [] }: {
  fleetId: string; agentId: string; authKey?: string; preview?: HealthHistoryEvent[]; checked?: boolean;
  /** The checks with a problem open now, by detector. */
  open?: string[];
}) {
  const [events, setEvents] = useState<HealthHistoryEvent[] | null>(preview ?? null);
  // More than one page in the window: the list says there's more without a count.
  const [more, setMore] = useState(false);
  const [actions, setActions] = useState<ControlActor[]>([]);
  const [table, toggle] = useTableView();
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    if (preview) return;
    let live = true;
    setEvents(null);
    healthHistory(fleetId, { ...historyDays(DAYS), agentId }, authKey).then(
      (page) => { if (live) { setEvents(page ? page.events : null); setMore(!!page?.cursor); } },
      () => { if (live) setEvents(null); },
    );
    return () => { live = false; };
  }, [fleetId, agentId, authKey, preview]);

  useEffect(() => {
    if (preview || !events?.some((e) => e.actor)) return;
    let live = true;
    fetchControlActors(fleetId, [...events].reverse().find((e) => e.actor)!.at).then((a) => { if (live) setActions(a); }, () => {});
    return () => { live = false; };
  }, [fleetId, events, preview]);

  const cells = useMemo(() => historyStrip(events ?? [], DAYS), [events]);
  if (!events) return null;
  const title = <h2 className="wr-panel__title">Health history</h2>;
  // Open now, with nothing about it in these 30 days.
  const older = open.filter((d) => !events.some((e) => e.detector === d));
  const stillOpen = older.length > 0 && (
    <p className={css.open} data-open="older">
      <strong>Open now</strong>: {older.map(checkName).join(', ')}. Found more than {DAYS} days ago.
    </p>
  );
  if (events.length === 0) {
    if (stillOpen) return <section className={`wr-panel ${css.hh}`}><div className={css.hhRow}>{title}</div>{stillOpen}</section>;
    if (!checked) return null;
    return <section className={`wr-panel ${css.hh}`}><div className={css.hhRow}>{title}<span className={css.cap}>No problems in the last {DAYS} days</span></div></section>;
  }
  const said = (e: HealthHistoryEvent) => `${EVENT_LABEL[e.event] ?? e.event}${e.actor ? ` by ${whoActed(e.actor, actions)}` : ''}`;
  const entry = (e: HealthHistoryEvent) => (<>
    <span className={css.cap}>{formatInZone(new Date(e.at), { month: 'short', day: 'numeric' })}, {fmtTime(e.at)}</span>
    <span><strong style={{ fontWeight: 600 }}>{checkName(e.detector)}</strong>: {said(e)}</span>
  </>);
  const latest = latestHistoryDay(cells);
  const selected = picked && cells.some((c) => c.day === picked && c.events.length) ? picked : latest;
  // An entry outside the strip's days (the engine's days are UTC) still shows: the list has everything.
  if (table || !selected) {
    return (
      <section className={`wr-panel ${css.hh}`}>
        <div className={css.hhRow}>{title}<span className={`${css.cap} ${css.end}`}>Last {DAYS} days</span>{selected && toggle}</div>
        {stillOpen}
        <ul className={css.hist}>
          {events.slice(0, SHOWN).map((e, i) => <li key={`${e.at}-${i}`} className={css.entry}>{entry(e)}</li>)}
        </ul>
        {(events.length > SHOWN || more) && (
          <p className={css.cap} style={{ margin: '8px 0 0' }}>
            {more ? 'More' : `${events.length - SHOWN} more`} in the health report: Download report on Performance and Cost.
          </p>
        )}
      </section>
    );
  }
  return (
    <section className={`wr-panel ${css.hh}`}>
      <div className={css.hhRow}>
        {title}
        <span className={css.cap}>{shortDay(cells[0].day)}</span>
        <Strip cells={cells} selected={selected} said={said} onPick={setPicked} />
        <span className={css.cap}>Today</span>
        {toggle}
      </div>
      {stillOpen}
      <div className={css.say} aria-live="polite">
        {cells.find((c) => c.day === selected)!.events.map((e, i) => <div key={`${e.at}-${i}`} className={css.entry}>{entry(e)}</div>)}
      </div>
    </section>
  );
}

/** The 30 days: a short track cell for a quiet day, a taller mark for a day with entries. One tab stop; arrows move between marked days. */
function Strip({ cells, selected, said, onPick }: { cells: HistoryCell[]; selected: string; said: (e: HealthHistoryEvent) => string; onPick: (day: string) => void }) {
  const marked = cells.filter((c) => c.events.length > 0);
  const pts = useChartPoints({
    n: marked.length,
    tip: (i) => ({
      label: marked[i].label,
      rows: marked[i].events.map((e) => ({ name: `${checkName(e.detector)}: ${said(e)}`, value: '' })),
      note: marked[i].day === selected ? 'Selected' : undefined,
    }),
    onSelect: (i) => onPick(marked[i].day),
  });
  let at = -1;
  return (
    <div className={`wr-chart ${css.strip}`} role="group" aria-label={`Health history, last ${cells.length} days: ${marked.length} ${plural(marked.length, 'day')} with entries. Arrow keys move between them, Enter shows a day.`} {...pts.frameProps}>
      {cells.map((c) => {
        if (!c.tone) return <span key={c.day} className={css.day} title={c.label} />;
        const i = ++at;
        return (
          <span
            key={c.day} {...pts.pointProps(i)} className={css.day} data-tone={c.tone}
            data-selected={c.day === selected || undefined} data-focus={pts.focused === i || undefined}
            aria-label={`${c.label}: ${c.events.length} ${plural(c.events.length, 'entry', 'entries')}. ${HISTORY_TONE_WORD[c.tone]}${c.day === selected ? ', selected' : ''}`}
            style={{ background: chartColor(HISTORY_PAINT[c.tone]) }}
          />
        );
      })}
      <span className="wr-sr-only" aria-live="polite">{pts.live}</span>
      {pts.tipNode}
    </div>
  );
}
