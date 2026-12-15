import { Suspense } from 'react';
import { SandboxEntry } from '@/components/sandbox/SandboxEntry';
import { roiPlannerOn } from '@/lib/roi/flag';

export default function SandboxPage() {
  // SandboxEntry reads the address (useSearchParams), so it renders on the client.
  // The planner flag is read here, on the server, for the quiet "My business cases" link.
  return <Suspense><SandboxEntry businessCases={roiPlannerOn()} /></Suspense>;
}
