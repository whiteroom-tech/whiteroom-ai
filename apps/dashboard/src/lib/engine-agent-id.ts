// The agent ids the engine's management API takes. Its proxy records any
// name without control characters (safe-key.ts agentNameError), so a fleet can
// hold agents ("lead-agent hispanic_latino u1") whose id the management API's
// validator (performance/run-id.ts ID_PATTERN) refuses with a 400. The
// dashboard doesn't send those ids; the page says the read isn't available
// for that agent id instead of "Couldn't load".

const ENGINE_AGENT_ID = /^[a-zA-Z0-9_\-.:@]{1,128}$/;
/** Names that key plain objects in the engine (concepts/safe-key.ts): refused too. */
const RESERVED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** Whether the engine's management API takes this agent id. */
export const isEngineAgentId = (id: unknown): id is string => typeof id === 'string' && ENGINE_AGENT_ID.test(id) && !RESERVED_KEYS.has(id);

/** What a read says for an agent whose id the engine's API can't take. */
export const AGENT_ID_UNSUPPORTED = 'Not available for this agent id';
