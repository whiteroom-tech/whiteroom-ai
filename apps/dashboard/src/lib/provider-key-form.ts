// What the Fleet key page's "Provider keys" form checks before it sends a key,
// and what it sends. Pure, so the rules and the engine payload are testable
// without rendering the page.

import { azureOpenAIEndpoint } from '@/lib/azure-endpoint';
import { bedrockMantleEndpoint } from '@/lib/bedrock-endpoint';
import type { ProviderKey } from '@/lib/whiteroom/types';

export type ProviderTab = 'direct' | 'azure' | 'aws';

/** The store_key arguments: the engine names the provider itself only for sk-ant- / sk- keys. */
export interface ProviderKeyRequest {
  key: string;
  endpoint?: string;
  provider?: 'azure-openai' | 'bedrock-mantle';
  /** Optional: the one agent this key is for. */
  boundAgent?: string;
}

export type ProviderKeyCheck = { ok: true; request: ProviderKeyRequest } | { ok: false; error: string };

export const PROVIDER_LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  azure: 'Azure OpenAI',
  'azure-openai': 'Azure OpenAI',
  'bedrock-mantle': 'AWS Bedrock',
};

export function providerKeyRequest(tab: ProviderTab, rawKey: string, rawEndpoint: string): ProviderKeyCheck {
  const key = rawKey.trim();
  if (tab === 'azure') {
    if (key.length < 12) return { ok: false, error: 'Enter your Azure API key (from the Azure portal → Keys and Endpoint).' };
    if (!rawEndpoint.trim()) return { ok: false, error: 'Enter your Azure endpoint URL (e.g. https://myresource.openai.azure.com).' };
    const endpoint = azureOpenAIEndpoint(rawEndpoint);
    if (!endpoint) return { ok: false, error: 'Endpoint must be your Azure resource URL (e.g. https://myresource.openai.azure.com).' };
    return { ok: true, request: { key, endpoint, provider: 'azure-openai' } };
  }
  if (tab === 'aws') {
    if (/^(AKIA|ASIA)[A-Z0-9]{12,}$/.test(key)) {
      return { ok: false, error: 'That’s an AWS access key ID. Create a Bedrock API key instead (Bedrock console → API keys).' };
    }
    if (/^[A-Za-z0-9/+]{40}$/.test(key)) {
      return { ok: false, error: 'That looks like an AWS secret access key. Create a Bedrock API key instead (Bedrock console → API keys).' };
    }
    if (/^sk-/.test(key)) {
      return { ok: false, error: 'That looks like an Anthropic or OpenAI key. Add it under the Anthropic or OpenAI tab.' };
    }
    if (key.length < 20) return { ok: false, error: 'Enter your Bedrock API key (Bedrock console → API keys).' };
    if (!rawEndpoint.trim()) return { ok: false, error: 'Enter the AWS region your Bedrock models run in (e.g. us-east-1).' };
    const endpoint = bedrockMantleEndpoint(rawEndpoint);
    if (!endpoint) return { ok: false, error: 'Region must be an AWS region code like us-east-1 or eu-west-1.' };
    return { ok: true, request: { key, endpoint, provider: 'bedrock-mantle' } };
  }
  if (!/^sk-/.test(key) || key.length < 12) {
    return { ok: false, error: 'That does not look like a provider API key (sk-ant-… for Anthropic, sk-… for OpenAI).' };
  }
  return { ok: true, request: { key } };
}

/** Providers whose calls are the Anthropic Messages API, so they use the Anthropic SDK. */
export function isAnthropicWire(provider: string): boolean {
  return provider === 'anthropic' || provider === 'bedrock-mantle';
}

/** The environment line shown with a freshly issued proxy URL. */
export function issuedEnvHint(provider: string, url: string): string {
  if (provider === 'azure' || provider === 'azure-openai') return `export AZURE_OPENAI_ENDPOINT=${url}`;
  if (provider === 'openai') return `export OPENAI_BASE_URL=${url}/v1`;
  return `export ANTHROPIC_BASE_URL=${url}`;
}

/**
 * A note under a connected key's proxy URL, or null. The OpenAI SDKs don't add
 * /v1 to a base URL (the Anthropic SDK does), so the bare URL 404s there.
 */
export function proxyUrlNote(provider: string): string | null {
  return provider === 'openai' ? 'For OpenAI SDKs, add /v1 to the end.' : null;
}

/** The Fleet key tab a connected key's recipe is on. */
export function providerTab(provider: string): ProviderTab {
  if (provider === 'azure' || provider === 'azure-openai') return 'azure';
  if (provider === 'bedrock-mantle') return 'aws';
  return 'direct';
}

/** A proxy URL as it comes back when a key is connected: the only time it can be shown. */
export interface IssuedUrl {
  proxyUrl: string;
  keyHint: string;
  provider: string;
  /** The dashboard saved it, so it can be revealed again later; otherwise this is the only time it shows. */
  saved?: boolean;
}

/** A listed key's prefix: the engine's `wrKey` without its trailing dots. */
export const keyPrefix = (k: Pick<ProviderKey, 'wrKey'>) => k.wrKey.replace(/\.+$/, '');

/** Whether a listed key's proxy URL is saved, given the saved keys' prefixes. */
export function savedPrefixFor(k: Pick<ProviderKey, 'wrKey'>, saved: readonly string[]): string | null {
  const prefix = keyPrefix(k);
  if (prefix.length < 12) return null;
  return saved.find((p) => p === prefix || p.startsWith(prefix) || prefix.startsWith(p)) ?? null;
}

/** A proxy URL with its key hidden: enough to recognise it. */
export function maskProxyUrl(origin: string, prefix: string): string {
  return `${origin}/${prefix.slice(0, 10)}…`;
}

/**
 * What a tab's recipe can say about its proxy URL. The page has it just after
 * a key is connected ("issued"). Later it is with the key in Provider keys,
 * behind Reveal ("saved"), unless the key was connected before URLs were
 * saved ("shown-once": the URL can't be shown; keyHint names the key when
 * the tab has exactly one such key). "none": no key yet.
 */
export type ProxyUrlState =
  | { kind: 'issued'; issued: IssuedUrl }
  | { kind: 'saved' }
  | { kind: 'shown-once'; keyHint: string | null }
  | { kind: 'none' };

export function proxyUrlState(tab: ProviderTab, issued: IssuedUrl | null, keys: ProviderKey[] | null, saved: readonly string[] = []): ProxyUrlState {
  if (issued && providerTab(issued.provider) === tab) return { kind: 'issued', issued };
  // A key that is off (pending removal) has no working URL to point at.
  const own = (keys ?? []).filter((k) => !k.pending && providerTab(k.provider) === tab);
  if (own.length === 0) return { kind: 'none' };
  const lost = own.filter((k) => !savedPrefixFor(k, saved));
  if (lost.length === 0) return { kind: 'saved' };
  return { kind: 'shown-once', keyHint: lost.length === 1 ? lost[0].keyHint : null };
}

/** A recipe with the issued proxy URL in place of the placeholder; unchanged when there is none to show. */
export function withProxyUrl(text: string, placeholder: string, state: ProxyUrlState): string {
  return state.kind === 'issued' ? text.replaceAll(placeholder, state.issued.proxyUrl) : text;
}

/**
 * What the add-key form holds while someone types. The form is mounted per
 * provider tab (key={tab}), so switching tabs starts from EMPTY_KEY_FORM.
 */
export interface KeyFormState {
  value: string;
  endpoint: string;
  /** "Only for agent": empty for a key every agent in the fleet can use. */
  agent: string;
  status: 'idle' | 'saving' | 'error';
  msg: string;
}

export type KeyFormAction =
  | { type: 'edit'; field: 'value' | 'endpoint' | 'agent'; text: string }
  | { type: 'saving' }
  /** A key was connected: clear what was typed. */
  | { type: 'connected' }
  | { type: 'error'; msg: string };

export const EMPTY_KEY_FORM: KeyFormState = { value: '', endpoint: '', agent: '', status: 'idle', msg: '' };

export function keyFormReducer(state: KeyFormState, action: KeyFormAction): KeyFormState {
  switch (action.type) {
    // Typing while a key is saving must not re-enable Connect: a second click
    // would send a duplicate store_key and issue a second proxy URL.
    case 'edit': return { ...state, [action.field]: action.text, status: state.status === 'saving' ? 'saving' : 'idle' };
    case 'saving': return state.status === 'saving' ? state : { ...state, status: 'saving', msg: '' };
    case 'connected': return { ...state, value: '', endpoint: '', agent: '', status: 'idle' };
    case 'error': return { ...state, status: 'error', msg: action.msg };
  }
}

/**
 * The naming help shown with a freshly issued key: the SDK its calls use, and
 * whether the Claude Code line applies. Claude Code on a Bedrock key would
 * also need Bedrock model ids configured, so that line is left out there.
 */
export function agentNamingFor(provider: string): { provider: 'anthropic' | 'openai'; claudeCode: boolean } {
  return { provider: isAnthropicWire(provider) ? 'anthropic' : 'openai', claudeCode: provider !== 'bedrock-mantle' };
}

/** Whether Connect may send: never while a store_key is already in flight. */
export function canSubmitKey(state: KeyFormState): boolean {
  return state.status !== 'saving';
}

/**
 * Why an "Only for agent" name can't be used, or null. The engine's rules
 * (concepts/safe-key.ts agentNameError), so a bad name is caught here
 * rather than as an error after Connect.
 */
export function boundAgentError(name: string): string | null {
  if (['__proto__', 'constructor', 'prototype'].includes(name)) return 'That agent name is reserved. Pick another.';
  if (name.length > 128) return 'Agent names can be up to 128 characters.';
  if (/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(name)) return 'Agent names can’t contain control characters.';
  return null;
}

/** What Connect sends for this form: the key check, plus the agent when one is named. */
export function keyFormRequest(tab: ProviderTab, form: Pick<KeyFormState, 'value' | 'endpoint' | 'agent'>): ProviderKeyCheck {
  const check = providerKeyRequest(tab, form.value, form.endpoint);
  if (!check.ok) return check;
  const boundAgent = form.agent.trim();
  if (!boundAgent) return check;
  const error = boundAgentError(boundAgent);
  return error ? { ok: false, error } : { ok: true, request: { ...check.request, boundAgent } };
}

/** The key list's note for a key made for one agent; null for a fleet-wide key. */
export function keyScopeLabel(key: { agentId?: string }): string | null {
  return key.agentId ? `only for ${key.agentId}` : null;
}
