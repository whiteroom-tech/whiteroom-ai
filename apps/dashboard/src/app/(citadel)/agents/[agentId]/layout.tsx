import type { Metadata } from 'next';
import { agentIdFromSegment } from '@/lib/agent-detail';

// "lead-agent · WhiteRoom": the agent's id, like the page header. Absolute, as
// the run page's is, so the tab never reads a bare "Agent".
export async function generateMetadata({ params }: { params: Promise<{ agentId: string }> }): Promise<Metadata> {
  const id = agentIdFromSegment((await params).agentId);
  return { title: { absolute: `${id || 'Agent'} · WhiteRoom` } };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
