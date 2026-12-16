// /dev/fleet-key's sample key usage (?usage=…), for the preview's sample keys
// (preview.tsx): sk-wr-0000000000000000 (Anthropic, any agent), sk-wr-9z8y
// (Azure, any agent) and sk-wr-5c6d (Anthropic, tied to claims-triage).
import type { KeyUsagePreview } from '@/app/fleet-key/key-usage';
import type { KeyUsageRow } from '@/lib/key-usage';

const at = (h: number) => new Date(Date.parse('2026-12-15T12:00:00Z') - h * 3_600_000).toISOString();
const usage = (rows: KeyUsageRow[], truncated = false) => ({ from: at(24 * 7), to: at(0), rows, truncated });
const NAMES = { 'claims-intake': 'Claims intake', 'claims-triage': 'Claims triage' };

/** Each agent on its own key or a key for any agent; the Azure key unused. */
const CALM: KeyUsageRow[] = [
  { keyPrefix: 'sk-wr-0000000000000000', credential: 'bound_key', agentId: 'claims-intake', calls: 412, lastAt: at(0.2) },
  { keyPrefix: 'sk-wr-5c6d', credential: 'bound_key', agentId: 'claims-triage', calls: 96, lastAt: at(1) },
];

export const PREVIEW_KEY_USAGE: Record<string, KeyUsagePreview> = {
  calm: { usage: usage(CALM), names: NAMES },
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
  },
  // Calls on a key that's no longer in the list.
  removed: {
    usage: usage([...CALM, { keyPrefix: 'sk-wr-7e1f', credential: 'bound_key', agentId: 'claims-intake', calls: 18, lastAt: at(60) }], true),
    names: NAMES,
  },
  quiet: { usage: usage([]) },
  error: { usage: 'error' },
  // An engine without key_usage: the page as before.
  none: { usage: null },
};
