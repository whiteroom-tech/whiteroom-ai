'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Onboarding } from './onboarding';
import { ThemedShell } from '@/components/ThemedShell';
import { AppShell } from '@/components/AppShell';
import { analytics, initAnalytics } from '@/lib/analytics';
import { openFleetKey } from './actions';
import { clearedFleet, forgetCleared, rememberCleared, SandboxClearedLine, SandboxOpensLaterLine } from '@/components/sandbox/HomeFleetLines';
import { useArrivedLive, usePlanState, YoureLive } from '@/components/AccountPlanBanner';

export default function DashboardPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [loading, setLoading] = useState(true);
  const [provisionError, setProvisionError] = useState<string | null>(null);
  // No key or token: those stay on the server (open.ts). The key comes only on Reveal.
  const [props, setProps] = useState<{
    name: string; email: string; keyMask: string; fleetId: string; isNew: boolean;
  } | null>(null);
  const started = useRef(false);
  // A Free account's home fleet (free tier §4): its Sandbox opens later (over the sign-up cap), or it replaced a retired one.
  const [opensAt, setOpensAt] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);
  const plan = usePlanState();
  // Arrived from going live (?live=1): the one-time "You're live" line.
  const arrivedLive = useArrivedLive();

  useEffect(() => {
    if (status === 'loading') return;
    if (status === 'unauthenticated') {
      router.push('/sign-in');
      return;
    }
    if (started.current || !session?.user) return;
    started.current = true;

    async function handleUser(user: NonNullable<typeof session>['user']) {
      const email = user.email || '';
      const name = user.name || email.split('@')[0];
      // The fleet is set up (or checked) on the server, which also points this
      // browser's fleet session at it.
      const opened = await openFleetKey();
      if (opened.kind === 'error') {
        if (opened.clearedFleet) rememberCleared(opened.clearedFleet);
        setProvisionError(opened.error);
        setLoading(false);
        return;
      }
      if (opened.kind === 'over_cap') {
        setOpensAt(opened.opensAt);
        setLoading(false);
        return;
      }
      const { fleetId, isNew, keyMask } = opened;
      // The cleared line, once, over the fleet that replaced a retired one (also after a reload).
      if (opened.homeCleared) rememberCleared(fleetId);
      setCleared(clearedFleet() === fleetId);
      forgetCleared();

      setProps({ name, email, keyMask, fleetId, isNew });
      setLoading(false);

      initAnalytics();
      analytics.identify(user.id, { email });
      analytics.capture(isNew ? 'sign_up' : 'signed_in', { fleet_id: fleetId });
    }

    void handleUser(session.user).catch(() => {
      setProvisionError('Could not load your fleet. Please reload and try again.');
      setLoading(false);
    });
  }, [status, session, router]);

  if (loading) {
    return (
      <ThemedShell className="flex items-center justify-center">
        <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--tx2)' }}>Loading…</p>
      </ThemedShell>
    );
  }

  if (provisionError) {
    return (
      <ThemedShell className="flex items-center justify-center">
        <div className="text-center space-y-4" style={{ maxWidth: 400 }}>
          <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--bad)' }}>{provisionError}</p>
          <button
            onClick={() => { setProvisionError(null); setLoading(true); window.location.reload(); }}
            className="px-6 py-2 rounded-lg font-semibold cursor-pointer"
            style={{ fontSize: 'var(--fs-sm)', background: 'var(--raised)', color: 'var(--tx)', border: '1px solid var(--line2)' }}
          >
            Retry
          </button>
        </div>
      </ThemedShell>
    );
  }

  if (opensAt) {
    return (
      <AppShell fleet={null}>
        <div style={{ padding: 24, maxWidth: 560 }}><SandboxOpensLaterLine opensAt={opensAt} /></div>
      </AppShell>
    );
  }

  if (!props) return null;

  return (
    <AppShell fleet={props.fleetId}>
      {/* One-time lines sit in the page body above the lead, as Sandbox's do; plan banners are in AppShell's slot. */}
      <Onboarding
        {...props}
        notice={(arrivedLive && plan?.trialEndsAt) || cleared ? (
          <>
            {arrivedLive && plan?.trialEndsAt && <YoureLive trialEndsAt={plan.trialEndsAt} />}
            {cleared && <SandboxClearedLine />}
          </>
        ) : null}
        caveat={plan?.caveat}
      />
    </AppShell>
  );
}
