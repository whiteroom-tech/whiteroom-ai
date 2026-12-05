import { describe, expect, it, vi } from 'vitest';

// reviewerBody (Rev 10, N7): a reviewer's call carries only the fields its
// action takes, of the right type, and never owner_statement.
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ db: () => ({ query: vi.fn() }) }));
vi.mock('@/auth', () => ({ auth: async () => null }));

import { reviewerBody } from '@/lib/fleet-reviewers';

const body = (b: unknown) => JSON.stringify(b);
const parsed = (b: unknown) => JSON.parse(reviewerBody(body(b))!);

describe('reviewerBody', () => {
  it('refuses a body that isn’t a JSON object', () => {
    expect(reviewerBody('not json')).toBeNull();
    expect(reviewerBody('')).toBeNull();
    expect(reviewerBody('null')).toBeNull();
    expect(reviewerBody('"reviews_list"')).toBeNull();
    expect(reviewerBody(body([{ action: 'reviews_list', fleet_id: 'f1' }]))).toBeNull();
  });

  it('refuses any action a reviewer may not send, inherited object keys included', () => {
    for (const action of ['pack_set', 'tool_tags_set', 'review_create', 'review_link', 'packs_get', 'governance_create_rule', '__proto__', 'constructor', 'toString', 'hasOwnProperty', '', 'REVIEWS_LIST']) {
      expect(reviewerBody(body({ action, fleet_id: 'f1' })), action).toBeNull();
    }
    expect(reviewerBody(body({ fleet_id: 'f1' }))).toBeNull();
    expect(reviewerBody(body({ action: ['reviews_list'], fleet_id: 'f1' }))).toBeNull();
    // A literal "__proto__" key in the JSON is an own key: still not an allowed field, so it never reaches the engine.
    expect(reviewerBody('{"action":"reviews_list","fleet_id":"f1","__proto__":{"action":"pack_set"}}')).toBe(body({ action: 'reviews_list', fleet_id: 'f1' }));
  });

  it('keeps only each action’s fields', () => {
    const extra = { signer: 'owner', user_id: 'owner', as: 'owner', role: 'owner', ineligible_contacts: ['a1'], rule: { type: 'x' } };
    expect(parsed({ action: 'reviews_list', fleet_id: 'f1', ...extra })).toEqual({ action: 'reviews_list', fleet_id: 'f1' });
    expect(parsed({ action: 'review_get', fleet_id: 'f1', review_id: 'rv1', ...extra })).toEqual({ action: 'review_get', fleet_id: 'f1', review_id: 'rv1' });
    expect(parsed({ action: 'pack_status', fleet_id: 'f1', pack_id: 'insurance', agent_id: 'a1', ...extra }))
      .toEqual({ action: 'pack_status', fleet_id: 'f1', pack_id: 'insurance', agent_id: 'a1' });
  });

  it('drops owner_statement from a reviewer’s sign-off, true or false', () => {
    for (const owner_statement of [true, false]) {
      expect(parsed({ action: 'review_signoff', fleet_id: 'f1', review_id: 'rv1', outcome: 'approved', exceptions: [], owner_statement }))
        .toEqual({ action: 'review_signoff', fleet_id: 'f1', review_id: 'rv1', outcome: 'approved', exceptions: [] });
    }
  });

  it('passes exceptions’ objects through as sent, for the engine to check', () => {
    const exceptions = [{ row_id: 'ins.own_key', reason: 'Pilot', owner: 'Ops', ends_on: '2027-01-31', nested: { deep: [1] } }];
    expect(parsed({ action: 'review_signoff', fleet_id: 'f1', review_id: 'rv1', outcome: 'approved_with_exceptions', exceptions }).exceptions).toEqual(exceptions);
  });

  it('refuses a field of the wrong type, such as an object where an id goes', () => {
    expect(reviewerBody(body({ action: 'review_get', fleet_id: 'f1', review_id: { $ne: null } }))).toBeNull();
    expect(reviewerBody(body({ action: 'review_get', fleet_id: { id: 'f1' }, review_id: 'rv1' }))).toBeNull();
    expect(reviewerBody(body({ action: 'review_signoff', fleet_id: 'f1', review_id: 'rv1', outcome: ['approved'], exceptions: [] }))).toBeNull();
    expect(reviewerBody(body({ action: 'review_signoff', fleet_id: 'f1', review_id: 'rv1', outcome: 'approved', exceptions: { row_id: 'x' } }))).toBeNull();
    expect(reviewerBody(body({ action: 'pack_status', fleet_id: 'f1', pack_id: 7 }))).toBeNull();
  });

  it('leaves out a field that isn’t sent; the engine says what’s missing', () => {
    expect(parsed({ action: 'review_get', fleet_id: 'f1' })).toEqual({ action: 'review_get', fleet_id: 'f1' });
  });

  it('reads a footprint only with the review it’s for: agent and review required, nothing else forwarded', () => {
    expect(parsed({ action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a1', review_id: 'rv1', days: 7, owner_statement: true }))
      .toEqual({ action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a1', review_id: 'rv1' });
    expect(reviewerBody(body({ action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a1' }))).toBeNull();
    expect(reviewerBody(body({ action: 'agent_footprint', fleet_id: 'f1', review_id: 'rv1' }))).toBeNull();
    expect(reviewerBody(body({ action: 'agent_footprint', fleet_id: 'f1', agent_id: 'a1', review_id: ['rv1'] }))).toBeNull();
  });
});
