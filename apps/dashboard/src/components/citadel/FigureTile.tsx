"use client";

import { useId } from "react";
import { DataTable, type Column } from "@whiteroom/ui";
import { useTableView } from "@/components/agent/Disclosure";
import styles from "./FigureTile.module.css";

/** The tile's number and caption classes, for what goes inside a FigureTile. */
export const figureStyles = { num: `wr-num ${styles.num}`, cap: styles.cap };

/** A tile's Table view: the same figures as rows. */
export type FigureTable<R> = { columns: Column<R>[]; rows: R[]; rowKey: (r: R) => string };

/**
 * One compact tile: a small title that says its time ("now", "last 7 days"),
 * Table view as an icon, then the figure. `table` is the same counts as rows;
 * without it (loading, or the counts couldn't be read) there is no Table view.
 */
export function FigureTile<R>({ title, table, busy = false, children }: {
  title: string;
  table?: FigureTable<R>;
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
        ? <DataTable<R> caption={title} columns={table.columns} rows={table.rows} rowKey={table.rowKey} rowHeight={40} />
        : children}
    </section>
  );
}
