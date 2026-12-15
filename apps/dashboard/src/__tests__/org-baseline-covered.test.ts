import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { isCovered, validFleetId } from '@/lib/org-baseline-params';
import { coveredAmong } from '@/lib/org-rules-model';

describe('isCovered', () => {
  it('needs an active owner in the org, no exclusion, and not a Sandbox fleet', () => {
    expect(isCovered('fleet-a', true, false)).toBe(true);
    expect(isCovered('fleet-a', false, false)).toBe(false);
    expect(isCovered('fleet-a', true, true)).toBe(false);
    expect(isCovered('sandbox-a', true, false)).toBe(false);
  });
});

describe('validFleetId', () => {
  it('takes a non-empty string up to 200 characters', () => {
    expect(validFleetId('fleet-a')).toBe(true);
    expect(validFleetId('x'.repeat(200))).toBe(true);
    expect(validFleetId('x'.repeat(201))).toBe(false);
    expect(validFleetId('')).toBe(false);
    expect(validFleetId(42)).toBe(false);
    expect(validFleetId(null)).toBe(false);
  });
});

describe('coveredAmong', () => {
  it('drops Sandbox fleets, repeats and left-out fleets, in one read', async () => {
    const query = vi.fn(async (_sql: string, _params: unknown[]) => ({ rows: [{ fleet_id: 'fleet-b' }] }));
    const out = await coveredAmong('org-1', ['fleet-a', 'fleet-b', 'fleet-a', 'sandbox-x'], { query } as never);
    expect(out).toEqual(['fleet-a']);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual(['org-1', ['fleet-a', 'fleet-b']]);
  });

  it('reads nothing when every fleet is a Sandbox fleet', async () => {
    const query = vi.fn();
    expect(await coveredAmong('org-1', ['sandbox-x'], { query } as never)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});
