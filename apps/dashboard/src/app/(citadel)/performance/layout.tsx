import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Performance and Cost' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
