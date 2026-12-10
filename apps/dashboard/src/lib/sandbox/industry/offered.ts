// The industries a fleet's practice tests can test, by name, for the Sandbox's
// Industry test card (the industry test is set up only on the practice page).
import { practiceCapabilities } from '@/lib/sandbox/practice/api';
import { findPack } from './recommend';

/** The offered packs' names ("Insurance", "Investment firms"); none from an engine without industry tests. */
export async function industriesOffered(fleet: string): Promise<string[]> {
  const caps = await practiceCapabilities(fleet);
  return (caps?.industry?.packs ?? []).map((p) => findPack(p.id)?.name ?? p.id);
}
