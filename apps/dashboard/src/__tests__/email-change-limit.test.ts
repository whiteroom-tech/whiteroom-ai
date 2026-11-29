import { describe, it, expect, beforeEach } from 'vitest';
import { EMAIL_CHANGES_PER_WINDOW, MAX_TRACKED, resetEmailChangeLimit, takeEmailChange } from '@/lib/email-change-limit';

const MINUTE = 60_000;

describe('takeEmailChange', () => {
  beforeEach(resetEmailChangeLimit);

  it('allows the limit per 10 minutes, per account', () => {
    for (let i = 0; i < EMAIL_CHANGES_PER_WINDOW; i++) expect(takeEmailChange('u1', i)).toBe(true);
    expect(takeEmailChange('u1', MINUTE)).toBe(false);
    expect(takeEmailChange('u2', MINUTE)).toBe(true);
  });

  it('allows again once the window has passed, and a refusal is not counted', () => {
    for (let i = 0; i < EMAIL_CHANGES_PER_WINDOW; i++) takeEmailChange('u1', 0);
    expect(takeEmailChange('u1', 9 * MINUTE)).toBe(false);
    expect(takeEmailChange('u1', 10 * MINUTE)).toBe(true);
  });

  it('keeps a bounded number of accounts', () => {
    for (let i = 0; i < EMAIL_CHANGES_PER_WINDOW; i++) takeEmailChange('first', 0);
    for (let i = 0; i < MAX_TRACKED; i++) takeEmailChange(`u${i}`, 1);
    // The oldest account was dropped to make room, so it starts again.
    expect(takeEmailChange('first', 2)).toBe(true);
  });
});
