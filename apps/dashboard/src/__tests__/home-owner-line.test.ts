import { describe, expect, it } from 'vitest';
import { ownerText, type FleetOwners } from '@/lib/home-owners';

const none: FleetOwners = { owners: {}, partial: false };

describe('Overview: the owner line under an agent', () => {
  it('names the stored contact, and the owner when there is none', () => {
    const o: FleetOwners = { owners: { 'claims-intake': { label: 'Dana Okafor', eligible: true } }, partial: false };
    expect(ownerText(o, 'claims-intake')).toBe('Owner: Dana Okafor');
    expect(ownerText(o, 'renewals')).toBe('Owner: you');
    expect(ownerText(none, 'renewals')).toBe('Owner: you');
  });

  it('says so when a contact no longer counts', () => {
    expect(ownerText({ owners: { a: { label: 'Sam Lee', eligible: false } }, partial: false }, 'a')).toBe('Owner: Sam Lee, no longer eligible');
  });

  it('never claims the owner when the list was cut short', () => {
    expect(ownerText({ owners: {}, partial: true }, 'a')).toBe('Owner not checked');
  });

  it('an agent id that is also an object key reads as no contact', () => {
    expect(ownerText(none, 'constructor')).toBe('Owner: you');
  });
});
