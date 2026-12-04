// Fixture for server-client-boundary.test.ts: the allowed pattern.
import { Widget, type Shape } from './client-mod';
import { auditViewFromParam } from '@/lib/audit-view';

const shape: Shape = { v: auditViewFromParam('trail') };

export default function Page() {
  return <Widget v={shape} />;
}
