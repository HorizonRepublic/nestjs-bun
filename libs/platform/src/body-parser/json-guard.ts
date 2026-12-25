/**
 * Refuses JSON that could change a prototype once application code merges it.
 *
 * Why: JSON.parse() keeps "__proto__" as an own key, which a deep merge then follows.
 */
export abstract class JsonGuard {
  public static readonly protoKey = '__proto__';

  /** Said of a body with such a key, as NodeAdapter does. */
  public static readonly refusal = 'Object contains forbidden prototype property';

  private static readonly constructorKey = 'constructor';
  private static readonly prototypeKey = 'prototype';

  // Either key may be spelled with escapes of ASCII characters ("\u005f_proto__")
  private static readonly asciiEscape = String.raw`\u00`;

  /** Whether the value parsed from text holds "__proto__" or "constructor.prototype". */
  public static isPoisoned(text: string, value: unknown): boolean {
    const isSuspect =
      text.includes(JsonGuard.protoKey) ||
      text.includes(JsonGuard.constructorKey) ||
      text.includes(JsonGuard.asciiEscape);

    return isSuspect && JsonGuard.holdsForbiddenKey(value);
  }

  // A list instead of recursion: a deeply nested body must not overflow the stack
  private static holdsForbiddenKey(root: unknown): boolean {
    const pending: unknown[] = [root];

    while (pending.length > 0) {
      const node = pending.pop();

      if (typeof node !== 'object' || node === null) continue;
      if (Object.hasOwn(node, JsonGuard.protoKey)) return true;
      if (JsonGuard.hasPrototypeInConstructor(node)) return true;

      for (const child of Object.values(node)) {
        if (typeof child === 'object' && child !== null) pending.push(child);
      }
    }

    return false;
  }

  private static hasPrototypeInConstructor(node: object): boolean {
    if (!Object.hasOwn(node, JsonGuard.constructorKey)) return false;

    const value: unknown = Reflect.get(node, JsonGuard.constructorKey);

    return (
      typeof value === 'object' && value !== null && Object.hasOwn(value, JsonGuard.prototypeKey)
    );
  }
}
