import { notFound } from 'next/navigation';
import { OrgOverviewPreview } from './preview';

// Org console Overview with sample data: nothing is fetched or stored.
// Local development only: 404 in production.
export const metadata = { title: 'Org Overview preview' };

export default async function Page({ searchParams }: { searchParams: Promise<{ theme?: string; tab?: string; v?: string; n?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { theme, tab, v, n } = await searchParams;
  // ?theme=light | dark, ?tab=controls | risk, ?v=1 (the map Overview), ?n=67 | 2000 (a larger made-up org)
  return <OrgOverviewPreview theme={theme === 'light' || theme === 'dark' ? theme : undefined} tab={tab === 'controls' || tab === 'risk' ? tab : 'overview'} v2={v !== '1'} n={n === '67' || n === '2000' ? Number(n) : 0} />;
}
