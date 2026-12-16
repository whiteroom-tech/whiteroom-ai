// /dev/fleet-key's sample key usage (?usage=…), for the preview's sample keys
// (preview.tsx): sk-wr-0000000000000000 (Anthropic, any agent), sk-wr-9z8y
// (Azure, any agent) and sk-wr-5c6d (Anthropic, tied to claims-triage).
import type { KeyUsagePreview } from '@/app/fleet-key/key-usage';
import type { KeyUsageRow } from '@/lib/key-usage';

/** The preview's clock, fixed so the server and browser draw the same times. */
const NOW = Date.parse('2026-12-15T12:00:00Z');
const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const usage = (rows: KeyUsageRow[], truncated = false) => ({ rows, truncated });
const NAMES = { 'claims-intake': 'Claims intake', 'claims-triage': 'Claims triage' };

/** Each agent on its own key or a key for any agent; the Azure key unused. */
const CALM: KeyUsageRow[] = [
  { keyPrefix: 'sk-wr-0000000000000000', credential: 'bound_key', agentId: 'claims-intake', calls: 412, lastAt: at(0.2) },
  { keyPrefix: 'sk-wr-5c6d', credential: 'bound_key', agentId: 'claims-triage', calls: 96, lastAt: at(1) },
];

export const PREVIEW_KEY_USAGE: Record<string, KeyUsagePreview> = {
  calm: { usage: usage(CALM), names: NAMES, now: NOW },
  // Agents on the shared fleet key, the provider key alone, and one with no name found; another agent's name on the tied key.
  shared: {
    usage: usage([
      ...CALM,
      { keyPrefix: 'sk-wr-5c6d', credential: 'signed_name', agentId: 'fraud-check', calls: 7, lastAt: at(5) },
      { keyPrefix: 'sk-wr-9z8y', credential: 'fleet_key', agentId: 'policy-qa', calls: 54, lastAt: at(2) },
      { keyPrefix: null, credential: 'none', agentId: 'letters-bot', calls: 3, lastAt: at(30) },
      { keyPrefix: null, credential: 'fleet_key', agentId: null, calls: 2, lastAt: at(40) },
    ]),
    names: NAMES,
    now: NOW,
  },
  // Calls on a key that's no longer in the list, with the engine's rows cut (truncated: true).
  removed: {
    usage: usage([...CALM, { keyPrefix: 'sk-wr-7e1f', credential: 'bound_key', agentId: 'claims-intake', calls: 18, lastAt: at(60) }], true),
    names: NAMES,
    now: NOW,
  },
  quiet: { usage: usage([]), now: NOW },
  error: { usage: 'error' },
  // The read still on its way: the tiles' place is held.
  loading: { usage: undefined },
  // An engine without key_usage: the page as before.
  none: { usage: null },
};
