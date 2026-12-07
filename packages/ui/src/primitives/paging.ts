// A long list, one page at a time. Plain functions (no React), so a server
// file can use them too: import from '@whiteroom/ui/paging'. The page size is
// the caller's.

export interface PageOf<T> {
  rows: T[];
  /** The page shown, from 0: the one asked for, held inside the pages there are. */
  page: number;
  pages: number;
  /** The first and last row shown, counted from 1; both 0 for an empty list. */
  from: number;
  to: number;
  total: number;
}

/** The page's place in a list of `total` rows. `page` is held inside the pages there are. */
export function pageSpan(total: number, page: number, per: number): Omit<PageOf<never>, 'rows'> {
  const n = Math.max(0, Math.trunc(total) || 0);
  const size = Math.max(1, Math.trunc(per) || 1);
  const pages = Math.max(1, Math.ceil(n / size));
  const p = Math.min(Math.max(0, Math.trunc(page) || 0), pages - 1);
  return { page: p, pages, from: n ? p * size + 1 : 0, to: Math.min(n, p * size + size), total: n };
}

/** One page of a list that is already filtered and sorted: paging is the last step. */
export function pageOf<T>(items: readonly T[], page: number, per: number): PageOf<T> {
  const span = pageSpan(items.length, page, per);
  return { ...span, rows: items.slice(span.from ? span.from - 1 : 0, span.to) };
}

/** The page holding row `index` (from 0); 0 when the row isn't in the list. */
export function pageOfIndex(index: number, per: number): number {
  const i = Math.trunc(index);
  return !(i >= 0) ? 0 : Math.floor(i / Math.max(1, Math.trunc(per) || 1));
}

/** "13–24 of 47". */
export function pageRange(span: { from: number; to: number; total: number }): string {
  const n = (v: number) => v.toLocaleString('en-US');
  return `${n(span.from)}–${n(span.to)} of ${n(span.total)}`;
}
