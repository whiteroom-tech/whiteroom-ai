import { notFound } from 'next/navigation';
import { OrgBaselinePreview } from './preview';

// The org console's Controls tab with the Org baseline card, on sample data:
// nothing is fetched or stored. Local development only: 404 in production.
export const metadata = { title: 'Org baseline preview' };

export default async function Page({ searchParams }: { searchParams: Promise<{ theme?: string; state?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { theme, state } = await searchParams;
  // ?theme=light | dark, ?state=empty | progress | live (default) | off (the flag off: the tab as before)
  const s = state === 'empty' || state === 'progress' || state === 'off' ? state : 'live';
  return <OrgBaselinePreview theme={theme === 'light' || theme === 'dark' ? theme : undefined} state={s} />;
}
