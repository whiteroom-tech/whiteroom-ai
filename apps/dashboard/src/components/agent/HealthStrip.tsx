'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { chartColor, partPaint, useChartPoints } from '@whiteroom/ui';
import { healthHistory, type HealthHistoryEvent } from '@/lib/whiteroom/client';
import { fetchControlActors, type ControlActor } from '@/lib/control-actors';
import { formatInZone } from '@/lib/zone-time';
import { fmtTime, plural } from '@/lib/format';
import { ROUTES } from '@/lib/routes';
import { checkName, EVENT_LABEL, historyDays, whoActed } from '@/lib/health-history';
import { CHECK_PAINT, HISTORY_PAINT, HISTORY_TONE_WORD, historyStrip, latestHistoryDay, type CheckMark, type HistoryCell } from '@/lib/agent-page';
import { useTableView } from '@/components/agent/Disclosure';
import type { AgentHealthLine } from '@/lib/agent-detail';
import css from './agent-page.module.css';

/** Days the strip covers, and the entries Table view lists. */
const DAYS = 30;
const SHOWN = 10;

/**
 * Agent detail › Health: one strip with a mark per check the fleet health
 * check ran for this agent, its short result, 30 days of health history (a
 * taller mark on each day something happened) and the link to Performance.
 * Hover or arrow keys name each check and each day; picking a day writes its
 * entries under the strip. Table view lists the checks, when they ran, and
 * the newest ten history entries.
 *
 * With a problem open the strip is an amber panel that is never collapsed:
 * it names the problem, prints the latest day's entries, when it was checked
 * and the link. A problem open now with no entry in the history is named as
 * still open; only when the whole 30 days has been read ("Found more than 30
 * days ago") is its age said. While the history loads, when it fails, on an
 * engine without it, or when there is more than one page, it is just "Open
 * now". The strip never says "No problems" over an open one.
 *
 * The history is its own read: while it is out, on an engine without it and
 * when it fails, the strip shows the check alone. With no check and no
 * history there is nothing to show.
 */
export function HealthStrip({ fleetId, agentId, authKey, preview, line, marks = [], open = [] }: {
  fleetId: string; agentId: string; authKey?: string;
  /** /dev/agent sample: nothing is fetched. */
  preview?: HealthHistoryEvent[];
  /** The health check's line for this agent ("All 3 passed", checked "2 hours ago"); null when no check has looked at it. */
  line: AgentHealthLine | null;
  marks?: CheckMark[];
  /** The checks with a problem open now, by detector. */
  open?: string[];
}) {
  const [events, setEvents] = useState<HealthHistoryEvent[] | null>(preview ?? null);
  // More than one page in the window: the list says there's more without a count.
  const [more, setMore] = useState(false);
  const [actions, setActions] = useState<ControlActor[]>([]);
  const [table, toggle] = useTableView('Health');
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
  const list = events ?? [];
  if (!line && list.length === 0) return null;

  const warn = line?.tone === 'warn';
  const say = line?.text ?? '';
  const when = line?.checked ?? undefined;
  const said = (e: HealthHistoryEvent) => `${EVENT_LABEL[e.event] ?? e.event}${e.actor ? ` by ${whoActed(e.actor, actions)}` : ''}`;
  const entry = (e: HealthHistoryEvent, i: number, Tag: 'div' | 'li' = 'div') => (
    <Tag key={`${e.at}-${i}`} className={css.entry}>
      <span className={css.cap}>{formatInZone(new Date(e.at), { month: 'short', day: 'numeric' })}, {fmtTime(e.at)}</span>
      <span><strong style={{ fontWeight: 600 }}>{checkName(e.detector)}</strong>: {said(e)}</span>
    </Tag>
  );
  const latest = latestHistoryDay(cells);
  // A picked day shows its entries; with a problem open the latest day's show without picking.
  const selected = picked && cells.some((c) => c.day === picked && c.events.length) ? picked : warn ? latest : null;
  // Open now, with nothing about it in the history read. Its age is said only when all 30 days were read.
  const older = open.filter((d) => !list.some((e) => e.detector === d));
  const knownOlder = events !== null && !more;
  const stillOpen = older.length > 0 && (
    <p className={css.open} data-open="older"><strong>Open now</strong>: {older.map(checkName).join(', ')}.{knownOlder ? ` Found more than ${DAYS} days ago.` : ''}</p>
  );
  const link = <Link href={`${ROUTES.performance}#agent-health-heading`} className="wr-link">Details on Performance and Cost &rarr;</Link>;
  const head = <h2 className={`wr-agent-health__label ${css.hsTitle}`}>Health check</h2>;
  const cls = `wr-panel ${css.hs}`;

  if (table) {
    return (
      <section className={cls} data-tone={warn ? 'warn' : undefined}>
        {head}
        {line && <span className={css.say}>{say}</span>}
        <span className={css.hsEnd}>{link}{toggle}</span>
        <div className={css.under}>
          {when && <div className={css.entry}><span className={css.cap}>Checked</span><span>{when}</span></div>}
          {marks.map((m, i) => <div key={`${m.name}-${i}`} className={css.entry} data-check=""><span className={css.cap}>{m.word}</span><span>{m.name}</span></div>)}
        </div>
        {(list.length > 0 || stillOpen) && (
          <div className={css.under}>
            <strong style={{ fontWeight: 600 }}>Health history · last {DAYS} days</strong>
            {stillOpen}
            <ul className={css.entries} style={{ listStyle: 'none', margin: 0, padding: 0 }}>{list.slice(0, SHOWN).map((e, i) => entry(e, i, 'li'))}</ul>
            {(list.length > SHOWN || more) && <span className={css.cap}>{more ? 'More' : `${list.length - SHOWN} more`} in the health report: Download report on Performance and Cost.</span>}
          </div>
        )}
      </section>
    );
  }
  const hasMarks = cells.some((c) => c.events.length > 0);
  return (
    <section className={cls} data-tone={warn ? 'warn' : undefined} role={warn ? 'status' : undefined}>
      {head}
      {marks.length > 0 && <CheckMarks marks={marks} />}
      {line && <span className={css.say} title={when ? `Checked ${when}` : undefined}>{say}</span>}
      {hasMarks
        ? <><span className={css.cap}>Health history, last {DAYS} days</span><Strip cells={cells} selected={selected} said={said} onPick={(d) => setPicked((was) => (was === d && !warn ? null : d))} /></>
        // Nothing in 30 days: said once a check has looked at the agent and found nothing open.
        : events && line?.tone === 'ok' && !stillOpen && <span className={css.cap}>No problems in the last {DAYS} days</span>}
      <span className={css.hsEnd}>{!warn && link}{(marks.length > 0 || list.length > 0) && toggle}</span>
      {(selected || stillOpen || warn) && (
        <div className={css.under}>
          {stillOpen}
          <div aria-live="polite" className={css.entries}>{selected && cells.find((c) => c.day === selected)!.events.map((e, i) => entry(e, i))}</div>
          {warn && <div className={css.checked}>{when && <span className={css.cap}>Checked {when}</span>}{link}</div>}
        </div>
      )}
    </section>
  );
}

/** One mark per check: green passed, ringed amber a problem, an empty dashed box still waiting for data. One tab stop. */
function CheckMarks({ marks }: { marks: CheckMark[] }) {
  const pts = useChartPoints({ n: marks.length, tip: (i) => ({ label: marks[i].name, rows: [{ name: marks[i].word, value: '' }] }) });
  return (
    <span className={`wr-chart ${css.cells}`} role="group" aria-label={`Health checks, one mark per check: ${marks.map((m) => `${m.name} ${m.word}`).join(', ')}`} {...pts.frameProps}>
      {marks.map((m, i) => {
        const paint = CHECK_PAINT[m.result];
        return <span key={`${m.name}-${i}`} {...pts.pointProps(i)} className={css.cell} data-result={m.result} data-focus={pts.focused === i || undefined} style={m.result === 'needs_data' ? undefined : partPaint(paint.token, paint.pattern)} />;
      })}
      <span className="wr-sr-only" aria-live="polite">{pts.live}</span>
      {pts.tipNode}
    </span>
  );
}

/**
 * The 30 days: a short track cell for a quiet day, a taller mark for a day with entries. One tab stop; arrows
 * move between marked days. The marks are a few px wide, so the strip is one target for the pointer: hover, a
 * tap or a drag anywhere on it picks the nearest marked day.
 */
function Strip({ cells, selected, said, onPick }: { cells: HistoryCell[]; selected: string | null; said: (e: HealthHistoryEvent) => string; onPick: (day: string) => void }) {
  const marked = cells.filter((c) => c.events.length > 0);
  const els = useRef<(HTMLElement | null)[]>([]);
  els.current.length = marked.length;
  const pts = useChartPoints({
    n: marked.length,
    tip: (i) => ({
      label: marked[i].label,
      rows: marked[i].events.map((e) => ({ name: `${checkName(e.detector)}: ${said(e)}`, value: '' })),
      note: marked[i].day === selected ? 'Selected' : undefined,
    }),
    onSelect: (i) => onPick(marked[i].day),
  });
  // The marked day whose centre is nearest the pointer.
  const nearest = (x: number) => {
    let best = -1, gap = Infinity;
    els.current.forEach((el, i) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - x);
      if (d < gap) { gap = d; best = i; }
    });
    return best;
  };
  // A mark itself when the pointer is on one, else the nearest.
  const hit = (e: React.PointerEvent | React.MouseEvent) => {
    const on = els.current.indexOf(e.target as HTMLElement);
    return on >= 0 ? on : nearest(e.clientX);
  };
  let at = -1;
  return (
    <div
      className={`wr-chart ${css.strip}`} role="group" aria-label={`Health history, last ${cells.length} days: ${marked.length} ${plural(marked.length, 'day')} with entries. Arrow keys move between them, Enter shows a day.`} {...pts.frameProps}
      onPointerMove={(e) => { const i = hit(e); if (i >= 0 && i !== pts.active) pts.pointProps(i).onPointerEnter(); }}
      onClick={(e) => { const i = hit(e); if (i >= 0) pts.pointProps(i).onClick(); }}
    >
      {cells.map((c) => {
        if (!c.tone) return <span key={c.day} className={css.day} />;
        const i = ++at;
        const { ref } = pts.pointProps(i);
        return (
          <span
            key={c.day} ref={(el) => { ref(el); els.current[i] = el; }} className={css.day} data-tone={c.tone}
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
