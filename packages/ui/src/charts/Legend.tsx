import { MarkKey } from './interaction';
import type { ChartToken, MarkKind } from './tokens';

export type LegendItem = { label: string; token: ChartToken; kind?: MarkKind };

/**
 * A swatch and a word per series. The swatch matches the mark (solid, dashed,
 * outline, dot), so no series is told apart by colour alone. Text stays in
 * text colours; the swatch carries the hue.
 */
export function Legend({ items }: { items: LegendItem[] }) {
  if (!items.length) return null;
  return (
    <ul className="wr-legend" aria-label="Legend">
      {items.map((it) => (
        <li key={`${it.token}-${it.kind ?? 'solid'}-${it.label}`}>
          <MarkKey token={it.token} kind={it.kind} />
          <span>{it.label}</span>
        </li>
      ))}
    </ul>
  );
}
