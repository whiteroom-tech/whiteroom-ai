"use client";

// Controls' two figure cards and the rule rows' count bars (Dashboard UX spec
// C3). They draw numbers the page already shows: the lead line's rules by
// mode and "caught this week", and each row's 7-day count. Nothing is read here.

import { useEffect, useLayoutEffect, useRef } from "react";
import { ChartCard, MeterBar, SplitBar, partPaint, type ChartToken, type PartPattern } from "@whiteroom/ui";
import { fmtCount } from "@/lib/format";
import type { GovernanceTally } from "@/lib/governance";
import { caughtParts, modeParts, type leadCounts } from "@/lib/controls-view";
import styles from "./figures.module.css";

type Key = { label: string; value: number; token: ChartToken; pattern?: PartPattern };

const MODE_PAINT: Record<ReturnType<typeof modeParts>[number]["key"], { token: ChartToken; pattern?: PartPattern }> = {
  enforce: { token: "chart-1" },
  alert: { token: "chart-3" },
  watch: { token: "chart-neutral" },
  off: { token: "chart-track", pattern: "dashed" },
};

/** Swatch, count and word per part: the count is on screen, not only in the hover. */
function Keys({ items }: { items: Key[] }) {
  return (
    <ul className={styles.keys} aria-label="Legend">
      {items.map((k) => (
        <li key={k.label}>
          <span aria-hidden="true" className={styles.swatch} style={partPaint(k.token, k.pattern)} />
          <span><strong>{fmtCount(k.value)}</strong> {k.label}</span>
        </li>
      ))}
    </ul>
  );
}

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
 * Rules by mode, and Caught this week. `lead` and `tally` are the lead line's
 * own values. `tally` null: this week's counts aren't in (`loading`) or
 * couldn't be read, when the lead line leaves them out too.
 */
export function RuleFigures({ lead, tally, loading }: { lead: ReturnType<typeof leadCounts>; tally: GovernanceTally | null; loading: boolean }) {
  const modes = modeParts(lead).map((m) => ({ ...m, ...MODE_PAINT[m.key] }));
  const caught = tally ? caughtParts(tally) : null;
  const actedLabel = caught ? `Acted: ${caught.rows.slice(0, 5).map((r) => `${fmtCount(r.count)} ${r.word}`).join(", ")}` : "Acted";
  return (
    <div className={styles.figs}>
      <ChartCard title="Rules by mode" height={64} table={tableOf("Mode", "Rules", modes.map((m) => ({ name: m.label, count: m.value })))}>
        <div className={styles.fig}>
          <p className={`wr-num ${styles.num}`}>{fmtCount(lead.total)}</p>
          <SplitBar label="Rules by mode" height={14} parts={modes.map((m) => ({ label: m.label, value: m.value, token: m.token, pattern: m.pattern }))} />
          {/* As the lead line: Alert only and Off are named only when there are some. */}
          <Keys items={modes.filter((m) => m.key === "enforce" || m.key === "watch" || m.value > 0)} />
        </div>
      </ChartCard>
      <ChartCard
        title="Caught this week"
        height={64}
        state={caught ? "ready" : loading ? "loading" : "empty"}
        emptyText="This week’s counts aren’t available."
        table={caught ? tableOf("What rules did", "Times", caught.rows.map((r) => ({ name: r.word[0].toUpperCase() + r.word.slice(1), count: r.count }))) : undefined}
      >
        {caught && (
          <div className={styles.fig}>
            <p className={`wr-num ${styles.num}`}>{fmtCount(caught.total)}</p>
            <SplitBar label="Caught this week" height={14} parts={[
              { label: actedLabel, value: caught.acted, token: "chart-2" },
              { label: "Would have acted (Watch)", value: caught.would, token: "chart-neutral" },
            ]} />
            {caught.total > 0
              ? <Keys items={[{ label: "acted", value: caught.acted, token: "chart-2" }, { label: "would have acted (Watch)", value: caught.would, token: "chart-neutral" }]} />
              : <p className={styles.none}>None this week.</p>}
          </div>
        )}
      </ChartCard>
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
