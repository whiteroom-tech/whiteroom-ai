// What a server action can send back. React's Flight serializer takes
// primitives, arrays, plain objects (prototype exactly Object.prototype),
// Date, Map, Set and a few other built-ins; a null-prototype object or a class
// instance makes the client get an error instead of the value. This walks a
// value and returns the path of the first part React would refuse, or null.
export function flightUnsafePath(value: unknown, path = '$', seen = new Set<object>()): string | null {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' || typeof value === 'symbol' ? path : null;
  }
  if (seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const bad = flightUnsafePath(value[i], `${path}[${i}]`, seen);
      if (bad) return bad;
    }
    return null;
  }
  if (value instanceof Date) return null;
  if (value instanceof Map) {
    for (const [k, v] of value) {
      const bad = flightUnsafePath(k, `${path}<key>`, seen) ?? flightUnsafePath(v, `${path}.get(${String(k)})`, seen);
      if (bad) return bad;
    }
    return null;
  }
  if (value instanceof Set) {
    for (const v of value) {
      const bad = flightUnsafePath(v, `${path}<item>`, seen);
      if (bad) return bad;
    }
    return null;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return path;
  for (const k of Object.getOwnPropertyNames(value)) {
    const bad = flightUnsafePath((value as Record<string, unknown>)[k], `${path}.${k}`, seen);
    if (bad) return bad;
  }
  return null;
}
