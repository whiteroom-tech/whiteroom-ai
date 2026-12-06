'use client';

import { useState } from 'react';
import { Hint } from '../primitives/Hint';
import { Button } from '../primitives/Button';
import { DataTable, type Column } from '../primitives/DataTable';
import { Skeleton } from '../primitives/Skeleton';
import { Legend, type LegendItem } from './Legend';

export type ChartState = 'ready' | 'loading' | 'empty' | 'error' | 'partial';

/** The rows behind a chart, shown by "Table view" with the same values and formats as the hover. */
export type ChartTable<R> = { columns: Column<R>[]; rows: R[]; rowKey: (row: R) => string };

/**
 * A chart's card: title with an optional ⓘ, the legend, a "Table view"
 * toggle that swaps the chart for a `DataTable` of the same rows, and the
 * loading, empty, error and partial states. The table choice is kept in
 * memory for the life of the card only. `refreshing` dims the old chart
 * while new data loads, so nothing jumps.
 */
export function ChartCard<R>({
  title, name, hint, legend, table, state = 'ready', emptyText = 'Nothing in this range.', errorText = 'Couldn’t load this chart.',
  onRetry, note, refreshing = false, height = 160, actions, children, headingLevel = 2,
}: {
  title: React.ReactNode;
  /** Plain-text name for the table caption and the loading line, when `title` isn't a string. */
  name?: string;
  hint?: string;
  legend?: LegendItem[];
  table?: ChartTable<R>;
  state?: ChartState;
  emptyText?: React.ReactNode;
  errorText?: React.ReactNode;
  /** Shows "Try again" with the error, where the page has one today. */
  onRetry?: () => void;
  /** The partial-data line, in the warn colour (state 'partial'); also allowed on 'ready'. */
  note?: React.ReactNode;
  refreshing?: boolean;
  /** The plot's height, kept for the loading skeleton so nothing moves when it arrives. */
  height?: number;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  /** The title's heading level, for a chart inside a card that has its own heading. Default 2. */
  headingLevel?: 2 | 3 | 4;
}) {
  const [asTable, setAsTable] = useState(false);
  const hasData = state === 'ready' || state === 'partial';
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  const titleText = name ?? (typeof title === 'string' ? title : 'Chart');
  return (
    <section className="wr-panel wr-chart-card" aria-busy={state === 'loading' || refreshing || undefined}>
      <div className="wr-chart-card__head">
        <Heading className="wr-chart-card__title">{title}{hint && <Hint text={hint} />}</Heading>
        <div className="wr-chart-card__tools">
          {actions}
          {table && hasData && (
            <Button size={28} variant="ghost" onClick={() => setAsTable((v) => !v)}>
              {asTable ? 'Chart view' : 'Table view'}
            </Button>
          )}
        </div>
      </div>
      {legend && hasData && !asTable && <Legend items={legend} />}
      <div className="wr-chart-card__body" style={{ opacity: refreshing && hasData ? 0.55 : undefined }}>
        {state === 'loading' && (
          <div role="status">
            <span className="wr-sr-only">Loading {titleText}…</span>
            <Skeleton height={height} radius={8} />
          </div>
        )}
        {state === 'empty' && <p className="wr-chart-card__empty">{emptyText}</p>}
        {state === 'error' && (
          <div className="wr-chart-card__error" role="alert">
            <span>{errorText}</span>
            {onRetry && <Button size={28} onClick={onRetry}>Try again</Button>}
          </div>
        )}
        {hasData && (asTable && table
          ? <DataTable<R> caption={titleText} columns={table.columns} rows={table.rows} rowKey={table.rowKey} rowHeight={40} />
          : children)}
      </div>
      {note && hasData && <p className="wr-chart-card__note">{note}</p>}
    </section>
  );
}
