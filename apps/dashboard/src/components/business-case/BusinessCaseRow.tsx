import Link from 'next/link';
import { Tag } from '@whiteroom/ui';
import { BUSINESS_CASE_TAG_LABEL, type BusinessCaseMarker } from '@/lib/roi/marker';
import { ROUTES } from '@/lib/routes';

/**
 * Performance → Cost's business case row (Agent ROI MVP spec Rev 2.0 §6), after Cost
 * prediction: one line, drawn only from the marker the page's server component read. It never
 * fetches, and its links never prefetch, so the page sends nothing new for it on load, on a
 * poll, on hover or on a click elsewhere (T10). No marker: nothing at all, no gap.
 */
export function BusinessCaseRow({ marker }: { marker: BusinessCaseMarker | null | undefined }) {
  if (!marker) return null;
  if (marker.kind === 'none') {
    return (
      <div className="wr-pcard wr-bcrow">
        <span className="wr-bcrow__label">Business case</span>
        <span className="wr-bcrow__note">
          Is your AI agent paying for itself? <Link href={ROUTES.businessCase} prefetch={false} className="wr-link">Calculate ROI &rarr;</Link>
        </span>
      </div>
    );
  }
  const href = `${ROUTES.businessCase}/${encodeURIComponent(marker.id)}`;
  if (marker.kind === 'linked') {
    // The fleet on screen is tracked: its month, as one link to the plan's Actuals.
    return (
      <div className="wr-pcard wr-bcrow">
        <span className="wr-bcrow__label">Business case</span>
        <span className="wr-bcrow__note">
          <Link href={`${href}#actuals`} prefetch={false} className="wr-link"><span className="wr-bcrow__title">{marker.title}</span> · {marker.line} &rarr;</Link>
        </span>
        {marker.tag && <Tag tone="warn">{BUSINESS_CASE_TAG_LABEL[marker.tag]}</Tag>}
      </div>
    );
  }
  return (
    <div className="wr-pcard wr-bcrow">
      <span className="wr-bcrow__label">Business case</span>
      <span className="wr-bcrow__note">
        <span className="wr-bcrow__title">{marker.title}</span>: {marker.line}
      </span>
      {marker.tag && <Tag tone="warn">{BUSINESS_CASE_TAG_LABEL[marker.tag]}</Tag>}
      <Link href={href} prefetch={false} className="wr-link wr-bcrow__go" aria-label={`View business case: ${marker.title}`}>View &rarr;</Link>
    </div>
  );
}
