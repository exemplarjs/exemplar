/** A map or weak map: what `computeIfAbsent` reads and writes. */
export interface MapLike<Key, Value> {
  get(key: Key): Value | undefined;
  set(key: Key, value: Value): unknown;
}

/** The value a map holds for a key, which `compute` gives and the map keeps when it holds none. */
export function computeIfAbsent<Key, Value>(map: MapLike<Key, Value>, key: Key, compute: () => Value): Value {
  let value = map.get(key);
  if (value === undefined) {
    value = compute();
    map.set(key, value);
  }
  return value;
}
