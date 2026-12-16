import { Suspense } from 'react';
import { SandboxEntry } from '@/components/sandbox/SandboxEntry';
import { roiNavOn } from '@/lib/roi/flag';

export default function SandboxPage() {
  // SandboxEntry reads the address (useSearchParams), so it renders on the client.
  // The business case link flag is read here, on the server, for the quiet "My business cases" link.
  return <Suspense><SandboxEntry businessCases={roiNavOn()} /></Suspense>;
}
