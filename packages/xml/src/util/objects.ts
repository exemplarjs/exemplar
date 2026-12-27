/** An object type whose properties may be left out rather than undefined. */
type WithoutUndefined<T> = { -readonly [Key in keyof T]?: Exclude<T[Key], undefined> };

/** A copy of an object without its undefined properties, for an optional property to be absent rather than undefined. */
export function omitUndefined<T extends object>(properties: T): WithoutUndefined<T> {
  const defined: WithoutUndefined<T> = {};
  for (const key in properties) {
    if (properties[key] !== undefined) defined[key] = properties[key] as WithoutUndefined<T>[typeof key];
  }
  return defined;
}
