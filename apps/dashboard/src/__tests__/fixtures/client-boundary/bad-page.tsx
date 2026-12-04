// Fixture for server-client-boundary.test.ts: the line numbers are asserted.
import { helper, Widget } from './client-mod';

export default function Page() {
  return (
    <div>
      <Widget v={helper} />
      {helper('a')}
      {[helper].length}
      {Widget.name}
    </div>
  );
}
