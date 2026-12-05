'use client';

import { Suspense } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useFleetAuth } from '@/hooks/useFleetAuth';
import { FleetLogin } from '@/components/citadel/FleetLogin';
import { AgentDetail } from '@/components/agent/AgentDetail';
import { AgentReview } from '@/components/agent/AgentReview';
import { agentIdFromSegment } from '@/lib/agent-detail';
import { reviewFleetOf } from '@/lib/packs';

function AgentDetailPage() {
  const params = useParams<{ agentId: string }>();
  const search = useSearchParams();
  const auth = useFleetAuth();
  const agentId = agentIdFromSegment(params.agentId);
  // The review (Industry checks): a view of the agent page, opened from Audit.
  const pack = search.get('view') === 'review' ? search.get('pack') : null;
  // A review on a fleet the viewer reviews (Rev 10, N7): read-only, needing only their account. The server checks the grant.
  const reviewFleet = pack && auth.status !== 'checking' ? reviewFleetOf(search.get('fleet'), auth.fleetId) : null;
  if (pack && reviewFleet && auth.needs !== 'sign_in') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, flex: 1 }}>
        <AgentReview key={`${reviewFleet}/${agentId}/${pack}`} fleetId={reviewFleet} agentId={agentId} packId={pack} reviewer />
      </div>
    );
  }
  if (auth.status !== 'authenticated') return <FleetLogin auth={auth} />;
  if (pack) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, flex: 1 }}>
        <AgentReview key={`${auth.fleetId}/${agentId}/${pack}`} fleetId={auth.fleetId!} agentId={agentId} packId={pack} />
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, flex: 1 }}>
      <AgentDetail
        key={agentId}
        fleetId={auth.fleetId!}
        authKey={auth.authKey}
        agentId={agentId}
        from={search.get('from') === 'runs' ? 'runs' : 'home'}
        onAuthError={auth.resetSession}
      />
    </div>
  );
}

export default function Page() {
  return <Suspense><AgentDetailPage /></Suspense>;
}
