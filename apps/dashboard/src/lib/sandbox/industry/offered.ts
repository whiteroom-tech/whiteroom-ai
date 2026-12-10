// The industries a fleet's practice tests can test, and links that open the
// practice page with one picked. The industry test is set up only on the
// practice page; these links save the reader picking it there by hand.
import { practiceCapabilities } from '@/lib/sandbox/practice/api';
import { ROUTES } from '@/lib/routes';
import { findPack } from './recommend';

export interface OfferedIndustry {
  id: string;
  name: string;
  /** The agent type to pick: the pack's only tested type. Absent when it has several (the reader picks one). */
  type?: string;
}

/** The offered packs by name ("Insurance", "Investment firms"); none from an engine without industry tests. */
export async function industriesOffered(fleet: string): Promise<OfferedIndustry[]> {
  const caps = await practiceCapabilities(fleet);
  return (caps?.industry?.packs ?? []).map((p) => ({
    id: p.id,
    name: findPack(p.id)?.name ?? p.id,
    ...(p.agentTypes.length === 1 && { type: p.agentTypes[0] }),
  }));
}

/** A pack or agent type id from the address, as the catalog shapes them, else null. */
export const validIndustryId = (v: string | null | undefined) => (v && /^[a-z0-9_-]{1,40}$/.test(v) ? v : null);

/**
 * The practice page with the industry test picked: the agent's own test, deep,
 * this industry and (when given) agent type. `base` is where the page would go
 * anyway (from the Sandbox it names the agent and the Sandbox's key).
 */
export function industryTestHref(industry: string, opts: { type?: string | null; agent?: string | null; base?: string } = {}): string {
  const base = opts.base ?? ROUTES.practiceTest;
  const [path, query = ''] = base.split('?');
  const q = new URLSearchParams(query);
  if (opts.agent && !q.has('agent')) q.set('agent', opts.agent);
  q.set('industry', industry);
  if (opts.type) q.set('type', opts.type);
  return `${path}?${q.toString()}`;
}
