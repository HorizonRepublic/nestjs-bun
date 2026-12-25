/**
 * Finds a binary value that a message refers to more than once.
 *
 * Why: no client of Socket.IO sends one, and a small message could stand for a huge one.
 */
export abstract class RepeatedBinary {
  public static isIn(values: readonly unknown[]): boolean {
    // Nothing inside that could come twice
    if (values.every((value) => RepeatedBinary.isFlat(value))) return false;

    return RepeatedBinary.search(values);
  }

  private static isFlat(value: unknown): boolean {
    if (!RepeatedBinary.isObject(value)) return true;
    if (RepeatedBinary.isBinary(value)) return false;

    return !Object.values(value).some((item) => RepeatedBinary.isObject(item));
  }

  // No recursion: the client decides how deep a message goes
  private static search(values: readonly unknown[]): boolean {
    const pending: unknown[] = [...values];
    const seen = new Set<object>();

    while (pending.length > 0) {
      const value = pending.pop();

      if (!RepeatedBinary.isObject(value)) continue;

      const isBinary = RepeatedBinary.isBinary(value);

      if (seen.has(value)) {
        if (isBinary) return true;

        continue;
      }

      seen.add(value);

      if (isBinary) continue;

      for (const item of Object.values(value)) pending.push(item);
    }

    return false;
  }

  private static isObject(value: unknown): value is object {
    return typeof value === 'object' && value !== null;
  }

  private static isBinary(value: object): boolean {
    return ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Blob;
  }
}
