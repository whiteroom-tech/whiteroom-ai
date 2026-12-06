/**
 * Day or hour labels under a chart, in HTML so they scale with Text size.
 * Up to `every` columns get a label each; more get the first, middle and
 * last only. Long labels end in an ellipsis; the full text is in the hover.
 * `ticks` instead names the columns to label, by index.
 */
export function XLabels({ labels, every = 8, ticks }: { labels: string[]; every?: number; ticks?: number[] }) {
  const n = labels.length;
  if (n === 0) return null;
  if (ticks) {
    // The labels asked for, each centred under its own column (the first and last keep to the chart's edges).
    const shown = [...new Set(ticks)].filter((i) => Number.isInteger(i) && i >= 0 && i < n).sort((a, b) => a - b);
    return (
      <div className="wr-chart__x" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, gap: 2 }}>
        {shown.map((i) => (
          <span key={i} style={{ gridColumn: `${i + 1} / span 1`, gridRow: 1, justifySelf: i === 0 ? 'start' : i === n - 1 ? 'end' : 'center', width: 'max-content', overflow: 'visible' }}>{labels[i]}</span>
        ))}
      </div>
    );
  }
  if (n <= every) {
    return (
      <div className="wr-chart__x" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {labels.map((l, i) => <span key={i}>{l}</span>)}
      </div>
    );
  }
  const mid = Math.floor((n - 1) / 2);
  return (
    <div className="wr-chart__x wr-chart__x--sparse" aria-hidden="true">
      <span>{labels[0]}</span>
      <span>{labels[mid]}</span>
      <span>{labels[n - 1]}</span>
    </div>
  );
}

/** The top of the scale (the largest value), above a hairline; the baseline is the plot's bottom edge. */
export function YMax({ text }: { text: string }) {
  return <div className="wr-chart__ymax" aria-hidden="true">{text}</div>;
}
