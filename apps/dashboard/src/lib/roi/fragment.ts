// The calculator's hand-off to the app (Agent ROI MVP spec Rev 2.0 §4): whiteroom.tech links to
// /business-case/import#e=<base64url JSON of the eight-key estimate>. The fragment never reaches
// a server or a Referer header. The import page reads it here, keeps it in this tab's
// sessionStorage, and clears it from the address. Pure apart from the storage helpers.

import { checkEstimate, type Estimate } from './calc';
import { FRAGMENT_MAX_BYTES } from './plan';

/** sessionStorage key: this tab only, gone when the tab closes. */
export const PENDING_ESTIMATE_KEY = 'wr_roi_pending_estimate';

export type FragmentRead =
  | { kind: 'none' }
  | { kind: 'bad' }
  | { kind: 'too_large' }
  | { kind: 'estimate'; estimate: Estimate };

function fromBase64Url(s: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  try {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** base64url of the estimate's JSON, as the website writes it. */
export function toFragment(estimate: Estimate): string {
  const bytes = new TextEncoder().encode(JSON.stringify(estimate));
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** An estimate's JSON text (from the fragment, storage or a file): the closed eight-key object or null. */
export function estimateFromJson(text: string): Estimate | null {
  if (new TextEncoder().encode(text).length > FRAGMENT_MAX_BYTES) return null;
  try {
    const o: unknown = JSON.parse(text);
    return checkEstimate(o) ? null : (o as Estimate);
  } catch {
    return null;
  }
}

/** Reads `#e=…` from a location hash. Anything else in the hash is ignored. */
export function readFragment(hash: string): FragmentRead {
  const h = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!h.startsWith('e=')) return { kind: 'none' };
  const raw = h.slice(2);
  // base64 is 4/3 of the bytes: refuse an oversize one before decoding it.
  if (raw.length > Math.ceil((FRAGMENT_MAX_BYTES * 4) / 3) + 4) return { kind: 'too_large' };
  const json = fromBase64Url(raw);
  if (json === null) return { kind: 'bad' };
  if (new TextEncoder().encode(json).length > FRAGMENT_MAX_BYTES) return { kind: 'too_large' };
  const estimate = estimateFromJson(json);
  return estimate ? { kind: 'estimate', estimate } : { kind: 'bad' };
}
