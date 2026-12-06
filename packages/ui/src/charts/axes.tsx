/**
 * Day or hour labels under a chart, in HTML so they scale with Text size.
 * Up to `every` columns get a label each; more get the first, middle and
 * last only. Long labels end in an ellipsis; the full text is in the hover.
 */
export function XLabels({ labels, every = 8 }: { labels: string[]; every?: number }) {
  const n = labels.length;
  if (n === 0) return null;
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
