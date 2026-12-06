import { notFound } from 'next/navigation';
import { HeldCallPreview } from './preview';

// Every Hold for approval state, for the mockup-parity check. Nothing is read.
// Local development only: 404 in production.
export const metadata = { title: 'Held call preview' };

export default function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <HeldCallPreview />;
}
