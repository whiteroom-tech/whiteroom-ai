import { describe, expect, it } from 'vitest';
import { issuedEnvHint, proxyUrlNote } from '@/lib/provider-key-form';

describe('proxyUrlNote', () => {
  it('tells OpenAI users to add /v1, which their SDK does not add', () => {
    expect(proxyUrlNote('openai')).toBe('For OpenAI SDKs, add /v1 to the end.');
    expect(issuedEnvHint('openai', 'https://p.example/sk-wr-x')).toBe('export OPENAI_BASE_URL=https://p.example/sk-wr-x/v1');
  });
  it('says nothing for providers whose URL works as copied', () => {
    for (const p of ['anthropic', 'azure-openai', 'azure', 'bedrock-mantle']) expect(proxyUrlNote(p)).toBeNull();
  });
});
