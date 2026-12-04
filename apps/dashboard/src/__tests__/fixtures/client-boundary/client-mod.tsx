'use client';

// Fixture for server-client-boundary.test.ts: a client module.
export function helper(x: string): string { return x; }
export function Widget({ v }: { v?: unknown }) { return <span>{String(v)}</span>; }
export type Shape = { v: string };
