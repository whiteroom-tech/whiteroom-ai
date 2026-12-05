import Link from 'next/link';
import { PLAN_HREF } from '@/lib/industry-plan-words';

/** Below Individual (D5): the one line, and for the owner the plan link. A reviewer can't change the owner's plan, so gets no link. */
export function PlanLine({ line, owner }: { line: string; owner: boolean }) {
  return (
    <p data-plan-line style={{ margin: 0, fontSize: 'var(--fs-md)', color: 'var(--tx2)' }}>
      {line}{owner && <> <Link href={PLAN_HREF} className="wr-link" style={{ fontWeight: 600 }}>Choose a plan</Link></>}
    </p>
  );
}
