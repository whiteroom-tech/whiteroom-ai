import { describe, expect, it, vi } from 'vitest';
vi.mock('posthog-js', () => ({ default: {} }));
import { isPrivatePath, scrubAnalyticsProperties } from '@/lib/analytics';

describe('analytics credential redaction', () => {
  it('removes URL query strings and fragments, including nested initial referrers', () => {
    const result = scrubAnalyticsProperties({
      $current_url: 'https://app.example.com/settings?token=secret#credential',
      $set: { $initial_referrer: 'https://app.example.com/auth/verify?token=secret&email=private' },
      fleet_token: 'secret',
      event_name: 'signed_in',
    });
    expect(result).toEqual({
      $current_url: 'https://app.example.com/settings',
      $set: { $initial_referrer: 'https://app.example.com/auth/verify' },
      event_name: 'signed_in',
    });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('business cases (Agent ROI MVP §7): no plan id or fragment reaches analytics from a URL or path', () => {
    const result = scrubAnalyticsProperties({
      $current_url: 'https://app.example.com/business-case/import#e=eyJ2ZXJzaW9uIjoxfQ',
      $referrer: 'https://app.example.com/business-case/00000000-0000-4000-8000-000000000001',
      $pathname: '/business-case/00000000-0000-4000-8000-000000000001?x=1',
      href: '/controls?rec=r1',
    });
    expect(result).toEqual({
      $current_url: 'https://app.example.com/business-case',
      $referrer: 'https://app.example.com/business-case',
      $pathname: '/business-case',
      href: '/controls?rec=r1',
    });
    expect(isPrivatePath('/business-case')).toBe(true);
    expect(isPrivatePath('/business-case/new')).toBe(true);
    expect(isPrivatePath('/business-cases')).toBe(false);
  });
});
