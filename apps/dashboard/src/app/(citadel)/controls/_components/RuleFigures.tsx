"use client";

// Controls' two compact tiles and the rule rows' count bars (Dashboard polish
// spec 5.1). The tiles are the page's first row: Rules by mode, now, and Rule
// matches, last 7 days, each a number, one bar and a caption that names every
// count. They draw what the page already read; nothing is read here.

import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { DataTable, MeterBar, Skeleton, SplitBar, type ChartToken, type PartPattern } from "@whiteroom/ui";
import { useTableView } from "@/components/agent/Disclosure";
import { fmtCount } from "@/lib/format";
import type { GovernanceTally } from "@/lib/governance";
import { caughtParts, matchParts, modeCaption, modeParts, type leadCounts } from "@/lib/controls-view";
import styles from "./figures.module.css";

const MODE_PAINT: Record<ReturnType<typeof modeParts>[number]["key"], { token: ChartToken; pattern?: PartPattern }> = {
  enforce: { token: "chart-1" },
  alert: { token: "chart-3" },
  watch: { token: "chart-neutral" },
  off: { token: "chart-track", pattern: "dashed" },
};

type Row = { name: string; count: number };
const tableOf = (first: string, second: string, rows: Row[]) => ({
  columns: [
    { key: "name", header: first, width: "minmax(140px,1fr)", render: (r: Row) => r.name },
    { key: "count", header: second, width: "96px", numeric: true, render: (r: Row) => fmtCount(r.count) },
  ],
  rows,
  rowKey: (r: Row) => r.name,
});

/**
 * One compact tile: a small title that says its time ("now", "last 7 days"),
 * Table view as an icon, then the figure. `table` is the same counts as rows;
 * without it (loading, or the counts couldn't be read) there is no Table view.
 */
function Tile({ title, table, busy = false, children }: {
  title: string;
  table?: ReturnType<typeof tableOf>;
  busy?: boolean;
  children: React.ReactNode;
}) {
  const id = useId();
  const [asTable, tableButton] = useTableView(title);
  return (
    <section className={`wr-panel ${styles.tile}`} aria-labelledby={id} aria-busy={busy || undefined}>
      <div className={styles.head}>
        <h2 id={id} className={styles.title}>{title}</h2>
        {table && tableButton}
      </div>
      {asTable && table
        ? <DataTable<Row> caption={title} columns={table.columns} rows={table.rows} rowKey={table.rowKey} rowHeight={40} />
        : children}
    </section>
  );
}

/**
 * Rules by mode, now, and Rule matches, last 7 days. `lead` counts the rules
 * shown (all, or one agent's); `tally` is the week's rule actions for the
 * same. `tally` null: the week's counts aren't in yet (`loading`) or couldn't
 * be read, and the tile says which instead of a 0.
 */
export function RuleFigures({ lead, tally, loading }: { lead: ReturnType<typeof leadCounts>; tally: GovernanceTally | null; loading: boolean }) {
  const modes = modeParts(lead).map((m) => ({ ...m, ...MODE_PAINT[m.key] }));
  const matches = tally ? matchParts(tally) : null;
  const rows = tally ? caughtParts(tally).rows : null;
  return (
    <div className={styles.figs}>
      <Tile title="Rules by mode, now" table={tableOf("Mode", "Rules", modes.map((m) => ({ name: m.label, count: m.value })))}>
        <p className={`wr-num ${styles.num}`}>{fmtCount(lead.total)} <small>{lead.total === 1 ? "rule" : "rules"}</small></p>
        <SplitBar label="Rules by mode" height={10} parts={modes.map((m) => ({ label: m.label, value: m.value, token: m.token, pattern: m.pattern }))} />
        <p className={styles.cap}>{modeCaption(lead)}</p>
      </Tile>
      <Tile
        title="Rule matches, last 7 days"
        busy={!matches && loading}
        table={rows ? tableOf("What rules did", "Times", rows.map((r) => ({ name: r.word[0].toUpperCase() + r.word.slice(1), count: r.count }))) : undefined}
      >
        {matches ? (
          <>
            <p className={`wr-num ${styles.num}`}>{fmtCount(matches.total)}</p>
            <SplitBar label="Rule matches" height={10} parts={[
              { label: "Alerts", value: matches.alerts, token: "chart-2" },
              { label: `Acted: ${matches.actedWords}`, value: matches.acted, token: "chart-1" },
              { label: "Would have acted (Watch)", value: matches.would, token: "chart-neutral" },
            ]} />
            <p className={styles.cap}>{matches.words.map((w) => `${fmtCount(w.count)} ${w.word}`).join(" · ")}</p>
          </>
        ) : loading ? (
          <div role="status">
            <span className="wr-sr-only">Loading rule matches…</span>
            <Skeleton height={64} radius={8} />
          </div>
        ) : <p className={styles.cap}>The last 7 days’ counts aren’t available.</p>}
      </Tile>
    </div>
  );
}

/** Room kept between a row's words and a bar moved towards them. */
const BAR_GAP = 16;

/**
 * Lines a card's row bars up in one column. Each bar sits before its count
 * text, so its place depends on how long that text is; here every bar is
 * drawn at the leftmost bar's place. Only the drawing moves (a transform):
 * the row's layout, and so every other item, stays exactly where it was. A
 * bar that would run into the row's own words moves only as far as it can.
 */
export function MeterColumn({ signature, children }: {
  /** What the rows and their counts are now: the bars are measured again only when this changes (or the card's width, or the fonts). */
  signature: string;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  // After the rows or their counts change (counts arrive after the rows), not on every render of the page.
  useLayoutEffect(() => { if (box.current) alignMeters(box.current); }, [signature]);
  useEffect(() => {
    const run = () => { if (box.current) alignMeters(box.current); };
    const seen = typeof ResizeObserver === "undefined" || !box.current ? null : new ResizeObserver(run);
    if (seen && box.current) seen.observe(box.current);
    void document.fonts?.ready.then(run);
    return () => seen?.disconnect();
  }, []);
  return <div ref={box}>{children}</div>;
}

/** Draws every bar in `box` at the leftmost bar's place, each as far as its row's own words allow. Starts from the bars' own places each time. */
export function alignMeters(box: HTMLElement): void {
  const bars = [...box.querySelectorAll<HTMLElement>("[data-count]")];
  for (const b of bars) b.style.transform = "";
  if (bars.length < 2) return;
  const rects = bars.map((b) => b.getBoundingClientRect());
  const column = Math.min(...rects.map((r) => r.left));
  bars.forEach((bar, i) => {
    const at = rects[i];
    if (at.left - column < 0.5) return;
    const row = bar.closest<HTMLElement>(".ctl-row");
    if (!row) return;
    let limit = row.getBoundingClientRect().left + (parseFloat(getComputedStyle(row).paddingLeft) || 0);
    // The words on the bar's own line: the rule's name and condition, and who it covers.
    // Measured as text, line by line: their boxes are wider than what they say.
    for (const words of row.querySelectorAll(".ctl-row__main, .ctl-row > .ctl-cap")) {
      const texts = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let t = texts.nextNode(); t; t = texts.nextNode()) {
        range.selectNodeContents(t);
        for (const line of range.getClientRects()) if (line.bottom > at.top && line.top < at.bottom) limit = Math.max(limit, line.right + BAR_GAP);
      }
    }
    const shift = Math.min(at.left - column, at.left - limit);
    if (shift >= 0.5) bar.style.transform = `translateX(${-shift}px)`;
  });
}

/** A rule row's count as a bar: `value` against the largest count in the same card. The count's own text stays beside it. */
export function RowMeter({ value, max, token }: { value: number; max: number; token: ChartToken }) {
  return (
    <span className={styles.meter} aria-hidden="true" data-count={value}>
      <MeterBar value={value} max={max} token={token} label="7-day count" interactive={false} />
    </span>
  );
}
