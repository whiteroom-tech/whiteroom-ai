'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { getUserProvisioning } from '@/lib/users';
import { Onboarding } from './onboarding';
import { ThemedShell } from '@/components/ThemedShell';
import { AppShell } from '@/components/AppShell';
import { analytics, initAnalytics } from '@/lib/analytics';
import { createFleet, tokenLogin, fleetProvisioned, registerAgent, claimFleet } from '@/lib/whiteroom/client';
import { finishSignIn, resyncFleetToken } from './provision';
import { ensureHomeFleet } from '@/lib/home-fleet';
import { clearedFleet, forgetCleared, rememberCleared, SandboxClearedLine, SandboxOpensLaterLine } from '@/components/sandbox/HomeFleetLines';
import { generateApiKey } from '@/lib/fleet-helpers';
import { useArrivedLive, usePlanState, YoureLive } from '@/components/AccountPlanBanner';

function emailToFleetId(email: string) {
  return email.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
}

export default function DashboardPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [loading, setLoading] = useState(true);
  const [provisionError, setProvisionError] = useState<string | null>(null);
  const [props, setProps] = useState<{
    name: string; email: string; apiKey: string; fleetId: string;
    fleetToken: string | null; isNew: boolean;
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
      let provisioning = await getUserProvisioning();
      // A key that's stored but can't be decrypted right now must never be
      // replaced: minting a new one would cut off every agent using the old one.
      if (provisioning.apiKeyUnreadable) {
        setProvisionError('We couldn’t load your fleet key right now. Your agents are not affected. Try again in a few minutes.');
        setLoading(false);
        return;
      }
      // A Free account's fleet is its home fleet, never the email-derived one:
      // with the home fleet not made, or the plan unknown and no fleet yet, nothing is made here.
      const home = await ensureHomeFleet();
      if (home.kind === 'failed' || (home.kind === 'unknown' && !provisioning.fleetId)) throw new Error('home fleet');
      if (home.kind === 'over_cap') {
        setOpensAt(home.opensAt);
        setLoading(false);
        return;
      }
      if (home.kind === 'ready') {
        if (home.cleared) rememberCleared(home.fleetId);
        if (home.fleetId !== provisioning.fleetId) provisioning = await getUserProvisioning();
      }
      // The fleet is fixed once provisioned. Deriving it from the email on
      // every load meant an email change silently provisioned a new, empty
      // fleet and revoked the old one's entitlement (audit F11).
      let fleetId = provisioning.fleetId ?? emailToFleetId(email);
      const isNew = !provisioning.apiKey || (home.kind === 'ready' && home.firstFleet);
      const apiKey = provisioning.apiKey ?? generateApiKey();
      let fleetToken = provisioning.fleetToken;

      // Assert the fleet on EVERY load, not just the first sign-in.
      //
      // create_fleet is idempotent, and fleetProvisioned() explains why the
      // response has to be read by its token rather than its error field.
      //
      // Deliberately NOT register_agent: that would invent a placeholder agent
      // ("setup-agent") just to bootstrap the fleet, which then sits idle in
      // the operator's grid forever. Real agents register themselves on their
      // first proxied call.
      //
      // Calling it unconditionally is what makes this self-healing: if the
      // fleet disappears from under us — data loss, a database migration, or
      // an engine outage during someone's first sign-in — it gets recreated
      // instead of leaving the account permanently stuck on "Fleet not found
      // or not initialized", with no code path that ever retries.
      let registered = false;
      let regError = '';
      try {
        const res = await createFleet(fleetId, apiKey);
        if (fleetProvisioned(res)) {
          fleetToken = res.fleetToken;
          registered = true;
        } else {
          regError = res.error ?? 'unknown error';
        }
      } catch (err) {
        regError = err instanceof Error ? err.message : 'network error';
      }

      // Fallback fleet, the save and its refusals: provision.ts.
      const outcome = await finishSignIn({
        apiKey, fleetId, fleetToken, registered, regError, isNew,
        stored: { fleetId: provisioning.fleetId, fleetToken: provisioning.fleetToken },
      });
      if (outcome.kind === 'error') {
        setProvisionError(outcome.error);
        setLoading(false);
        return;
      }
      ({ fleetId, fleetToken } = outcome);
      // The cleared line, once, over the fleet that replaced a retired one (also after a reload).
      setCleared(clearedFleet() === fleetId);
      forgetCleared();

      setProps({ name, email, apiKey, fleetId, fleetToken, isNew });
      setLoading(false);

      initAnalytics();
      analytics.identify(user.id, { email });
      analytics.capture(isNew ? 'sign_up' : 'signed_in', { fleet_id: fleetId });

      if (!isNew) {
        let needsReRegister = !fleetToken;

        if (fleetToken) {
          try {
            // Only a health check now: a token the engine no longer knows
            // means the fleet needs re-registering.
            const r = await tokenLogin(fleetToken);
            if (!(r.success && r.report)) needsReRegister = true;
          } catch {
            needsReRegister = true;
          }
        }

        if (needsReRegister) {
          try {
            const res = await registerAgent(fleetId, apiKey);
            if (res.fleetToken) {
              fleetToken = res.fleetToken;
            }
          } catch {}

          if (!fleetToken) {
            try {
              const claim = await claimFleet(fleetId, apiKey);
              if (claim.fleetToken) {
                fleetToken = claim.fleetToken;
              }
            } catch {}
          }

          if (fleetToken) {
            const resynced = await resyncFleetToken({ apiKey, fleetId, fleetToken });
            if (resynced.kind === 'error') setProvisionError(resynced.error);
            else setProps((prev) => prev ? { ...prev, fleetToken: resynced.fleetToken } : prev);
          }
        }
      }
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
