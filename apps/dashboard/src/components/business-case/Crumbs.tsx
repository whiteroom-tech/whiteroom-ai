import Link from 'next/link';
import { ROUTES } from '@/lib/routes';
import css from './business-case.module.css';

/**
 * The business case pages' breadcrumb: they belong to Performance and Cost (Agent ROI §6), so
 * the trail starts there. Without `here` it ends on "Business cases" (the list); with it,
 * "Business cases" links back to the list and `here` (a plan's title, or the page's name) ends it.
 * Phrasing content only, so it can sit in the page's h1.
 */
export function BusinessCaseCrumbs({ here }: { here?: string }) {
  return (
    <span className={css.crumbs}>
      <Link href={ROUTES.performance} className="wr-crumb">Performance and Cost</Link>
      <span aria-hidden="true">/</span>
      {here === undefined
        ? <span>Business cases</span>
        : <>
          <Link href={ROUTES.businessCase} className="wr-crumb">Business cases</Link>
          <span aria-hidden="true">/</span>
          <span>{here}</span>
        </>}
    </span>
  );
}
