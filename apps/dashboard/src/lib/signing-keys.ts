// The export signing keys this deployment pins (see app/api/fleet/signing-key).

const KEY = /^[A-Za-z0-9+/]{40,200}={0,2}$/;

export function pinnedSigningKeys(raw = process.env.WR_AUDIT_SIGNING_PUBLIC_KEYS): string[] | null {
  const keys = (raw ?? '').split(',').map((k) => k.trim()).filter((k) => KEY.test(k));
  return keys.length ? keys : null;
}
