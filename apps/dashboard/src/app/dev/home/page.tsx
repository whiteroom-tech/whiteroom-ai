import { notFound } from 'next/navigation';
import { HomePreview, type WeekState } from './preview';
import { PlanPreview } from '../plan-banners/provider';
import { FleetPreview } from './fleet-preview';

// Home with sample data, to check the populated layout without a fleet.
// Local development only: production builds return 404.
export const metadata = { title: 'Overview preview' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { empty, busy, view, plan, week, dots } = await searchParams;
  const weekState: WeekState = week === 'loading' || week === 'failed' || week === 'none' ? week : 'ok';
  // ?agents=<n>: a made-up fleet of that size, for the agent list's paging (fleet-preview.tsx).
  const sized = await searchParams;
  const count = Math.min(1000, Math.max(0, Math.floor(Number(sized.agents)) || 0));
  if (count > 0) return <FleetPreview agents={count} view={sized.view === 'table' || sized.view === 'cards' ? sized.view : null} live={sized.live === '1'} />;
  // ?plan=free (etc., app/dev/plan-banners/states.ts): that plan banner, and Home's connect-line caveat.
  return <PlanPreview name={plan}><HomePreview empty={empty === '1'} busy={busy === '1'} view={view === 'table' ? 'table' : 'cards'} weekState={weekState} dots={dots !== 'off'} /></PlanPreview>;
}
