// Every list that shows each agent (Overview, Compliance checks, Data and Risk) shows this many a page.
export const AGENTS_PER_PAGE = 12;

/**
 * A list in an order kept from earlier (ids), so rows stay where they were while their figures and
 * status change. One the kept order doesn't hold (a new agent) goes last, in the list's own order;
 * one that has gone simply isn't in `items`. With no order kept: the list as it came.
 */
export function inKeptOrder<T>(items: readonly T[], kept: readonly string[] | null, idOf: (item: T) => string): T[] {
  if (!kept) return [...items];
  const at = new Map(kept.map((id, i) => [id, i]));
  return items.map((item, i) => ({ item, k: at.get(idOf(item)) ?? kept.length + i })).sort((x, y) => x.k - y.k).map((x) => x.item);
}
