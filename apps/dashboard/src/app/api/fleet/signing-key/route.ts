// The keys WhiteRoom signs exports with, when this deployment pins them
// (WR_AUDIT_SIGNING_PUBLIC_KEYS: base64 DER SPKI, comma-separated, so a
// rotated key can sit beside the old one). The page checks a downloaded
// export against these instead of the key the engine names. Unset: `keys` is
// null and the page asks the engine for its published key. Public keys only,
// so nothing here needs a sign-in.

import { pinnedSigningKeys } from '@/lib/signing-keys';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json({ keys: pinnedSigningKeys() }, { headers: { 'Cache-Control': 'no-store' } });
}
