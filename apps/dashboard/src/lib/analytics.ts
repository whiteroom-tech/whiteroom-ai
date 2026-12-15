'use client';

type PostHog = typeof import('posthog-js').default;

// posthog-js loads only once analytics starts, so it isn't in every page's bundle.
let loaded: Promise<PostHog> | null = null;

export function initAnalytics() {
  if (loaded || typeof window === 'undefined') return;
  // Baked in at build time. The EU dashboard builds with "off": PostHog's
  // host is in the US, and nothing about its users should leave the EU.
  // With analytics never started, capture() and identify() below do nothing.
  if (process.env.NEXT_PUBLIC_ANALYTICS === 'off') return;
  loaded = import('posthog-js').then(({ default: posthog }) => {
    posthog.init('phc_kkHTFEiVyW2Bto9QDvoBK5JB8aS62cwzYZBZNexerM9J', {
      api_host: 'https://us.i.posthog.com',
      defaults: '2025-05-24',
      // This application renders live credentials. Keep collection explicit,
      // and never record authentication/confirmation pages or their URL tokens.
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      disable_session_recording: true,
      // Deliberate (security review Sept 22, item 3): nothing stored in the
      // browser, so each page load is a new anonymous ID. Losing identity across
      // reloads is the accepted cost; keep this as is (owner, Oct 15).
      persistence: 'memory',
      before_send: (event) => {
        if (window.location.pathname.startsWith('/auth/') ||
            window.location.pathname.startsWith('/settings/confirm-email') ||
            window.location.pathname === '/sign-in' ||
            isPrivatePath(window.location.pathname)) return null;
        if (event?.properties) {
          event.properties = scrubAnalyticsProperties(event.properties);
        }
        return event;
      },
    });
    return posthog;
  });
  // A chunk that fails to load (offline, a deploy in between) leaves analytics
  // off for this page instead of an unhandled rejection; the next init retries.
  loaded.catch(() => { loaded = null; });
}

/** Events before initAnalytics are dropped, as posthog-js did before it was initialised. */
export const analytics = {
  capture(event: string, properties?: Record<string, unknown>) { void loaded?.then((p) => p.capture(event, properties)); },
  identify(id: string, properties?: Record<string, unknown>) { void loaded?.then((p) => p.identify(id, properties)); },
};

/**
 * Business cases (Agent ROI MVP §7): nothing is captured on these pages, and a path naming one
 * (its plan id) is cut to the section, so no input or plan id reaches analytics from a
 * referrer or a later page's URL either.
 */
const PRIVATE_PREFIX = '/business-case';
export function isPrivatePath(pathname: string): boolean {
  return pathname === PRIVATE_PREFIX || pathname.startsWith(PRIVATE_PREFIX + '/');
}
const safePath = (pathname: string) => (isPrivatePath(pathname) ? PRIVATE_PREFIX : pathname);

export function scrubAnalyticsProperties(properties: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(properties).flatMap(([key, value]) => {
    if (/token|password|secret|api.?key/i.test(key)) return [];
    if (typeof value === 'string' && /^https?:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        value = `${url.origin}${safePath(url.pathname)}`;
      } catch {
        value = '[invalid URL]';
      }
    } else if (typeof value === 'string' && isPrivatePath(value.split(/[?#]/)[0])) {
      value = PRIVATE_PREFIX;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      value = scrubAnalyticsProperties(value as Record<string, unknown>);
    }
    return [[key, value]];
  }));
}
