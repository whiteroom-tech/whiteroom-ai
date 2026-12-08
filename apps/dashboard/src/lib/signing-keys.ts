// The export signing keys this deployment pins (see app/api/fleet/signing-key).

const KEY = /^[A-Za-z0-9+/]{40,200}={0,2}$/;

/**
 * `configured`: WR_AUDIT_SIGNING_PUBLIC_KEYS is set. `keys`: the entries that
 * read as keys. A pin that is set but holds no readable key leaves `keys`
 * empty, and the page then checks against nothing rather than fall back to
 * the engine's own word.
 */
export function pinnedSigningKeys(raw = process.env.WR_AUDIT_SIGNING_PUBLIC_KEYS): { configured: boolean; keys: string[] } {
  const entries = (raw ?? '').split(',').map((k) => k.trim()).filter(Boolean);
  const keys = entries.filter((k) => KEY.test(k));
  if (keys.length < entries.length) console.warn('[signing-keys] WR_AUDIT_SIGNING_PUBLIC_KEYS has an entry that isn’t a base64 DER key; it was left out.');
  return { configured: entries.length > 0, keys };
}
