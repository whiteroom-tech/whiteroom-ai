"use client";

// Controls' two figure cards and the rule rows' count bars (Dashboard UX spec
// C3). They draw numbers the page already shows: the lead line's rules by
// mode and "caught this week", and each row's 7-day count. Nothing is read here.

import { ChartCard, MeterBar, SplitBar, partPaint, type ChartToken, type PartPattern } from "@whiteroom/ui";
import type { GovernanceTally } from "@/lib/governance";
import { caughtParts, modeParts, type leadCounts } from "@/lib/controls-view";
import styles from "./figures.module.css";

const num = (n: number) => n.toLocaleString("en-US");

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
          <span><strong>{num(k.value)}</strong> {k.label}</span>
        </li>
      ))}
    </ul>
  );
}

type Row = { name: string; count: number };
const tableOf = (first: string, second: string, rows: Row[]) => ({
  columns: [
    { key: "name", header: first, width: "minmax(140px,1fr)", render: (r: Row) => r.name },
    { key: "count", header: second, width: "96px", numeric: true, render: (r: Row) => num(r.count) },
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
  const actedLabel = caught ? `Acted: ${caught.rows.slice(0, 5).map((r) => `${num(r.count)} ${r.word}`).join(", ")}` : "Acted";
  return (
    <div className={styles.figs}>
      <ChartCard title="Rules by mode" height={64} table={tableOf("Mode", "Rules", modes.map((m) => ({ name: m.label, count: m.value })))}>
        <div className={styles.fig}>
          <p className={`wr-num ${styles.num}`}>{num(lead.total)}</p>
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
            <p className={`wr-num ${styles.num}`}>{num(caught.total)}</p>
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

/** A rule row's count as a bar: `value` against the largest count in the same card. The count's own text stays beside it. */
export function RowMeter({ value, max, token }: { value: number; max: number; token: ChartToken }) {
  return (
    <span className={styles.meter} aria-hidden="true" data-count={value}>
      <MeterBar value={value} max={max} token={token} label="7-day count" interactive={false} />
    </span>
  );
}
