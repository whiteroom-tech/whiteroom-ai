'use client';

import { CardRow } from '@whiteroom/ui';
import { useRowOpen, type Attention } from '@/hooks/useRowOpen';
import css from './SettingsCard.module.css';

/** A card's closed-row form (the collapsed view): its one-line value, when it opens itself, and the links that open it. */
export type SettingsRow = {
  /** The row's value in one line; a warning is flagged in it (`warn`). */
  note: React.ReactNode;
  /** The line is a warning: shown in the warning colour. */
  warn?: boolean;
  /**
   * Opens it when something new needs it (something to act on inside): each cause, side by side, with a
   * failure count as one cause, so a second failure opens it again. Falsy causes are calm.
   */
  attention?: Attention;
  /** Other #ids that open it: a wrapper's or one inside its body. Its own `id` always does. */
  anchors?: string[];
};

/**
 * One card on Settings, Fleet key and Sandbox, as in the mockup: a 19px
 * title with an optional sub-line and right-hand action in the header, a
 * rule under it, then the body. `tone="danger"` is Delete account's red card.
 * With `row`, the card is a closed row instead (Settings, Fleet key's gateway keys): the title and its
 * one-line value, opening to the sub-line and body; a link to its #id opens it.
 */
export function SettingsCard({ id, anchor = false, title, sub, right, tone = 'default', level = 2, row, children }: {
  /** The heading's id stem; the section is labelled by it. */
  id: string;
  /**
   * Also put `id` on the section, so `#id` links land on the card. Opt-in:
   * some pages already wrap a card in an element with that id (Settings' `#alerts`).
   */
  anchor?: boolean;
  title: React.ReactNode;
  sub?: React.ReactNode;
  right?: React.ReactNode;
  tone?: 'default' | 'danger';
  /** Heading level: 2 on a page of cards, 3 inside a page section that has its own h2 (the Sandbox screens). */
  level?: 2 | 3;
  /** Show the card as a closed row. */
  row?: SettingsRow;
  children?: React.ReactNode;
}) {
  if (row) return <RowCard id={id} anchor={anchor} title={title} sub={sub} right={right} tone={tone} level={level} row={row}>{children}</RowCard>;
  const Heading = level === 3 ? 'h3' : 'h2';
  return (
    <section id={anchor ? id : undefined} className={`wr-panel wr-scard${tone === 'danger' ? ' wr-scard--danger' : ''}`} aria-labelledby={`${id}-title`}>
      <div className="wr-scard__head">
        <div style={{ minWidth: 0 }}>
          <Heading id={`${id}-title`} className="wr-panel__title wr-scard__title">{title}</Heading>
          {sub && <p className="wr-scard__sub">{sub}</p>}
        </div>
        {right && <div className="wr-scard__right">{right}</div>}
      </div>
      {children != null && <div className="wr-scard__body">{children}</div>}
    </section>
  );
}

function RowCard({ id, anchor, title, sub, right, tone, level, row, children }: {
  id: string;
  anchor: boolean;
  tone: 'default' | 'danger';
  level: 2 | 3;
  title: React.ReactNode;
  sub?: React.ReactNode;
  right?: React.ReactNode;
  row: SettingsRow;
  children?: React.ReactNode;
}) {
  const [open, toggle] = useRowOpen([id, ...(row.anchors ?? [])], row.attention ?? false);
  return (
    // A section as before, labelled by its title alone (the row's button also says its note). The body stays in the page
    // while closed, so what's typed in it (a new email, a webhook) is kept.
    <section aria-labelledby={`${id}-name`}>
      <CardRow cardId={anchor ? id : undefined} className={`${css.row}${tone === 'danger' ? ` ${css.danger}` : ''}`} heading level={level} id={`${id}-title`} bodyId={`${id}-body`} keepMounted
        label={<span id={`${id}-name`}>{title}</span>} note={row.note} tone={row.warn ? 'warn' : undefined} open={open} onToggle={toggle}>
        {(sub || right) && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px 16px', flexWrap: 'wrap' }}>
            {sub && <p className={`wr-scard__sub ${css.sub}`}>{sub}</p>}
            {right && <div className="wr-scard__right">{right}</div>}
          </div>
        )}
        {children}
      </CardRow>
    </section>
  );
}
