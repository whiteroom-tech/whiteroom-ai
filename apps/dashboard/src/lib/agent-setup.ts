// Agent setup (org console P4, spec Rev 2 section 5.3): where an agent runs
// and the platform it is orchestrated from, as the fleet's owner tells us.
// Shared by the agent page's form and the org console. Pure: no I/O.

import { isEngineAgentId } from '@/lib/engine-agent-id';

export const RUNS_ON = ['private_cloud', 'public_cloud', 'aws', 'azure', 'gcp', 'on_prem', 'other'] as const;
export type RunsOn = (typeof RUNS_ON)[number];
export const RUNS_ON_LABEL: Record<RunsOn, string> = {
  private_cloud: 'Private cloud', public_cloud: 'Public cloud', aws: 'AWS', azure: 'Azure', gcp: 'Google Cloud', on_prem: 'On-prem', other: 'Other',
};

export const PLATFORMS = ['aws', 'microsoft_365', 'google', 'custom_code', 'other'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_LABEL: Record<Platform, string> = {
  aws: 'AWS', microsoft_365: 'Microsoft 365', google: 'Google', custom_code: 'Custom code', other: 'Other',
};

/** Longest note kept with an "Other" answer. The migration's CHECK holds the same limit. */
export const NOTE_MAX = 120;

export interface AgentSetup {
  runsOn: RunsOn | null;
  platform: Platform | null;
  /** What "Other" means; kept only when one of the answers is Other. */
  note: string | null;
}

export const isRunsOn = (v: unknown): v is RunsOn => typeof v === 'string' && (RUNS_ON as readonly string[]).includes(v);
export const isPlatform = (v: unknown): v is Platform => typeof v === 'string' && (PLATFORMS as readonly string[]).includes(v);
export const isSetupAgentId = isEngineAgentId;
export const BAD_SETUP_AGENT_ID = 'This needs an agent id of letters, numbers and _ - . : @ only.';

/**
 * The answer as it is stored, or why it can't be. Each field may be empty
 * (null): an owner can answer one without the other. A note is trimmed, and
 * dropped unless an answer is Other.
 */
export function checkSetup(input: unknown): { ok: true; setup: AgentSetup } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Couldn’t read the answer. Try again.' };
  const { runsOn = null, platform = null, note = null } = input as Record<string, unknown>;
  if (runsOn !== null && !isRunsOn(runsOn)) return { ok: false, error: 'Pick where the agent runs from the list.' };
  if (platform !== null && !isPlatform(platform)) return { ok: false, error: 'Pick the platform from the list.' };
  if (note !== null && typeof note !== 'string') return { ok: false, error: 'Couldn’t read the note. Try again.' };
  const text = (note ?? '').trim();
  if (text.length > NOTE_MAX) return { ok: false, error: `Keep the note to ${NOTE_MAX} characters.` };
  const other = runsOn === 'other' || platform === 'other';
  return { ok: true, setup: { runsOn, platform, note: other && text ? text : null } };
}

/** The label for "Other" with its note ("Other: Snowflake"), or the plain label. */
export function setupLabel(kind: 'runsOn' | 'platform', setup: AgentSetup): string | null {
  const v = setup[kind];
  if (!v) return null;
  const label = kind === 'runsOn' ? RUNS_ON_LABEL[v as RunsOn] : PLATFORM_LABEL[v as Platform];
  return v === 'other' && setup.note ? `${label}: ${setup.note}` : label;
}
