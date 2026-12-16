import type React from 'react';

/**
 * One section of the collapsed view as one card: its title (with an optional quiet line
 * and links on the right), then closed rows (`CardRow`). A row that is its own `.wr-pcard` sits flush inside it.
 * Styles are the global wr-pgroup* classes in the dashboard's globals.css.
 */
export function SectionCard({ id, title, aside, className, children }: {
  id: string;
  title: React.ReactNode;
  aside?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={`wr-pgroup${className ? ` ${className}` : ''}`}>
      <div className="wr-pgroup__hd">
        <h2 id={id} className="wr-section-head__title">{title}</h2>
        {aside && <span className="wr-cap wr-pgroup__aside">{aside}</span>}
      </div>
      {children}
    </section>
  );
}
