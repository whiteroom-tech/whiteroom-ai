import { notFound } from 'next/navigation';
import { FleetKeyPreview } from './preview';
import { PlanPreview } from '../plan-banners/provider';

// Fleet key with sample data: nothing is provisioned, fetched or stored.
// Local development only: 404 in production.
export const metadata = { title: 'Fleet key preview' };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { keys, plan, usage } = await searchParams;
  // ?usage=calm | shared | removed | quiet | error | loading | none (with ?keys=1): which agent used which key; left out, an engine without key_usage.
  // ?plan=free | suspended | live (app/dev/plan-banners/states.ts): the plan banner, the caveat, or "You're live".
  return <PlanPreview name={plan} fleetKey><FleetKeyPreview withKeys={keys === '1'} usage={typeof usage === 'string' ? usage : undefined} /></PlanPreview>;
}
