import { notFound } from 'next/navigation';
import { OrgOverviewPreview } from './preview';

// Org console Overview with sample data: nothing is fetched or stored.
// Local development only: 404 in production.
export const metadata = { title: 'Org Overview preview' };

export default async function Page({ searchParams }: { searchParams: Promise<{ theme?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { theme } = await searchParams;
  // ?theme=light | dark
  return <OrgOverviewPreview theme={theme === 'light' || theme === 'dark' ? theme : undefined} />;
}
