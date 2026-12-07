'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Hint, Icon, SegmentedControl, SelectChip, FONT_MONO, type IconName } from '@whiteroom/ui';
import { Disclosure } from '@/components/agent/Disclosure';
import { performanceLiveFeed } from '@/lib/whiteroom/client';
import type { AuditEntry } from '@/lib/whiteroom/types';
import { safeGet, safeSet } from '@/lib/safe-storage';
import { liveFeedHelp } from '@/lib/metric-definitions';
import { ROUTES } from '@/lib/routes';
import { LoadingLine } from '@/components/citadel/States';
import { liveExpandable, liveRow, matchesFilter, pageWindow, onRefreshSignal, type LiveFilter, type LiveKind, type LiveRow, type LiveStep } from '@/lib/home';

const PAGE = 20;
const FETCH_LIMIT = 200;
const KIND: Record<LiveKind, { word: string; icon: IconName }> = {
  web: { word: 'Web', icon: 'globe' },
  tool: { word: 'Tool', icon: 'wrench' },
  file: { word: 'File', icon: 'file' },
  reply: { word: 'Reply', icon: 'reply' },
};
const FILTERS: LiveFilter[] = ['all', 'web', 'tools', 'replies'];

/**
 * The live feed (README › Home › Live feed): full detail, credentials removed, of what
 * agents said and did, from a separate store kept ttlHours and then deleted.
 * A closed row: never fetched until opened, because it holds customer content,
 * and closed again on every visit. Closing drops the loaded rows, cancels a
 * read that is out and resets the paging; opening reads again. The kind filter
 * is remembered per browser.
 */
export function LiveFeedPanel({ fleetId, authKey, refreshSignal, preview, previewOpen = true }: {
  fleetId: string;
  authKey?: string;
  refreshSignal: number;
  /** Sample rows for /dev/home: never fetches. */
  preview?: AuditEntry[];
  /** Whether a preview starts open (default) or closed, as a real page does. */
  previewOpen?: boolean;
}) {
  const [open, setOpen] = useState(!!preview && previewOpen);
  const [loading, setLoading] = useState(false);
  const [entries, setEntries] = useState<AuditEntry[]>(preview ?? []);
  const [total, setTotal] = useState(preview?.length ?? 0);
  const [ttlHours, setTtlHours] = useState(72);
  const [captureOff, setCaptureOff] = useState(false);
  const [error, setError] = useState(false);
  const [agent, setAgent] = useState('all');
  const [filter, setFilter] = useState<LiveFilter>(() => {
    const v = safeGet('wr_live_feed_filter');
    return FILTERS.includes(v as LiveFilter) ? (v as LiveFilter) : 'all';
  });
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Each load gets a number; Hide and newer loads bump it, so a response that
  // arrives late (after Hide, or after a newer Refresh) is dropped.
  const request = useRef(0);

  const load = useCallback(async () => {
    if (preview) return;
    const id = ++request.current;
    setLoading(true);
    setError(false);
    try {
      const res = await performanceLiveFeed(fleetId, { limit: FETCH_LIMIT }, authKey);
      if (id !== request.current) return;
      if (res.error) { setError(true); return; }
      setEntries(res.entries ?? []);
      setTotal(res.total ?? res.entries?.length ?? 0);
      setTtlHours(res.ttlHours ?? 72);
      setCaptureOff(res.capture === 'off');
      setError(false);
    } catch {
      if (id === request.current) setError(true);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [fleetId, authKey, preview]);

  // Refresh with the page, but only while revealed. Signals seen while hidden
  // count as handled, so reveal() is the only load when the feed opens.
  const handledSignal = useRef(refreshSignal);
  useEffect(() => {
    const next = onRefreshSignal(open, refreshSignal, handledSignal.current);
    handledSignal.current = next.handled;
    if (next.load) load();
  }, [refreshSignal, open, load]);

  const rows = useMemo(() => entries.map((e) => liveRow(e)), [entries]);
  const agents = useMemo(() => [...new Set(rows.map((r) => r.agent).filter(Boolean))].sort(), [rows]);
  // A picked agent that's gone from the loaded rows (after a reload or Hide)
  // falls back to All instead of filtering everything out.
  const activeAgent = agents.includes(agent) ? agent : 'all';
  const shown = rows.filter((r) => (activeAgent === 'all' || r.agent === activeAgent) && matchesFilter(r, filter));
  const win = pageWindow(shown, page, PAGE);
  const pageRows = win.rows;

  function reveal() { setOpen(true); load(); }
  function hide() { request.current += 1; setOpen(false); setEntries(preview ?? []); setTotal(preview?.length ?? 0); setError(false); setPage(0); setLoading(false); setExpanded(new Set()); }
  function toggle(key: string) { setExpanded((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; }); }
  function pickFilter(f: LiveFilter) { setFilter(f); setPage(0); safeSet('wr_live_feed_filter', f); }

  const kept = `What agents said and did. Kept ${ttlHours} hours, not part of the audit record.`;
  // The row says what it holds; a failed read says so there too, in red, as inside.
  const summary = open && error ? 'Live feed unavailable. Try Refresh.' : open && loading && rows.length === 0 ? `Loading… ${kept}` : kept;

  return (
    <Disclosure
      id="home-live-feed"
      title="Live feed"
      summary={summary}
      tone={open && error ? 'bad' : undefined}
      open={open}
      onToggle={() => (open ? hide() : reveal())}
      flush
      keepMounted={false}
      buttonTitle={open ? undefined : 'Opens the private detail, with credentials removed. Nothing is loaded until you click.'}
      actions={<Hint text={liveFeedHelp(ttlHours)} />}
    >
      <div className="wr-home-livefeed__bar">
        <span className="wr-live-badge"><span className="wr-dot wr-dot--ok" />Kept {ttlHours} h, then deleted</span>
        <span className="wr-home-livefeed__tools">
          <SelectChip label="Agent" value={activeAgent} onChange={(v) => { setAgent(v); setPage(0); }} options={[{ value: 'all', label: 'All agents' }, ...agents.map((a) => ({ value: a, label: a }))]} />
          <SegmentedControl<LiveFilter> label="Kind" value={filter} onChange={pickFilter} size={24} options={[{ value: 'all', label: 'Everything' }, { value: 'web', label: 'Web' }, { value: 'tools', label: 'Tools' }, { value: 'replies', label: 'Replies' }]} />
        </span>
      </div>
      {error && <div role="alert" style={{ padding: '10px 18px', fontSize: 'var(--fs-sm)', color: 'var(--bad)', borderBottom: '1px solid var(--line)' }}>Live feed unavailable. Try Refresh.</div>}
      {loading && rows.length === 0 && <LoadingLine />}
      {!loading && !error && shown.length === 0 && (
        <p style={{ margin: 0, padding: '14px 18px', fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>{captureOff ? 'The live feed is off for this fleet. An owner can turn it on in Settings › Data and privacy, unless personal details are removed.' : <>Nothing in the last {ttlHours} hours{filter !== 'all' || activeAgent !== 'all' ? ' for this filter' : ''}.</>}</p>
      )}
      {pageRows.map((r) => {
        const canOpen = liveExpandable(r);
        const isOpen = canOpen && expanded.has(r.key);
        const id = `live-${r.key}`;
        return (
          <div key={r.key} className="wr-live-row">
            <span style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', paddingTop: 2, whiteSpace: 'nowrap' }}>{r.time}</span>
            <span style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.agent}</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', whiteSpace: 'nowrap' }}><Icon name={KIND[r.kind].icon} size={12} />{KIND[r.kind].word}</span>
            <div style={{ minWidth: 0 }}>
              {canOpen ? (
                <button type="button" className="wr-live-toggle" aria-expanded={isOpen} aria-controls={id} onClick={() => toggle(r.key)}>
                  <span className="wr-live-chevron" data-open={isOpen || undefined}><Icon name="chevronDown" size={12} strokeWidth={2.5} /></span>
                  <span className="wr-live-summary">{r.summary}</span>
                </button>
              ) : (
                <div className="wr-live-summary" style={{ paddingLeft: 20 }}>{r.summary}</div>
              )}
              {isOpen && <LiveDetail id={id} row={r} />}
            </div>
          </div>
        );
      })}
      {shown.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 18px' }}>
          <span style={{ fontFamily: FONT_MONO, fontSize: 'var(--fs-sm)', color: 'var(--tx2)', whiteSpace: 'nowrap' }}>
            {win.from}&ndash;{win.to} of {shown.length} in the last {ttlHours} h{total > rows.length ? ` · newest ${rows.length} of ${total} loaded` : ''}
          </span>
          <span style={{ marginLeft: 'auto' }} />
          {win.page > 0 && <Button variant="ghost" size={28} onClick={() => setPage(win.page - 1)}>&larr; Newer</Button>}
          {win.to < shown.length && <Button size={28} onClick={() => setPage(win.page + 1)}>Older &rarr;</Button>}
          <a href={ROUTES.runs} className="wr-link">Open in Runs &rarr;</a>
        </div>
      )}
    </Disclosure>
  );
}

function Steps({ title, steps }: { title: string; steps: LiveStep[] }) {
  if (steps.length === 0) return null;
  return (
    <div className="wr-live-steps">
      <div className="wr-live-steps__title">{title}</div>
      {steps.map((st, i) => (
        <div key={i} className="wr-live-step" data-failed={st.failed || undefined}>
          <span className="wr-live-step__label">{st.failed ? 'Failed' : st.label}{st.tool && <span className="wr-live-step__tool"> {st.tool}</span>}</span>
          <span className="wr-live-step__text">{st.text || '(no arguments)'}</span>
        </div>
      ))}
    </div>
  );
}

/** The drill-down under a row: every call with its real arguments, and what came back. */
function LiveDetail({ id, row }: { id: string; row: LiveRow }) {
  return (
    <div id={id} className="wr-live-detail">
      {row.reply && <p className="wr-live-reply">{row.reply}</p>}
      <Steps title={`What it did · ${row.calls.length}`} steps={row.calls} />
      <Steps title={`What came back from earlier calls · ${row.results.length}`} steps={row.results} />
      {row.tokens !== null && <div className="wr-live-meta">{row.tokens.toLocaleString()} tokens</div>}
    </div>
  );
}
