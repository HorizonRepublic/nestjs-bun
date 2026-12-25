/**
 * Finds a binary value that a message refers to more than once.
 *
 * Why: no client of Socket.IO sends one, and a small message could stand for a huge one.
 */
export abstract class RepeatedBinary {
  // One pass and no recursion: the client decides how large and how deep a message is
  public static isIn(values: readonly unknown[]): boolean {
    const pending = values.filter((value) => RepeatedBinary.isObject(value));
    const seen = new Set<object>();

    while (pending.length > 0) {
      const value = pending.pop();

      if (value === undefined) continue;

      const isBinary = RepeatedBinary.isBinary(value);

      if (seen.has(value)) {
        if (isBinary) return true;

        continue;
      }

      seen.add(value);

      if (!isBinary) RepeatedBinary.addObjects(value, pending);
    }

    return false;
  }

  private static addObjects(value: object, pending: object[]): void {
    for (const item of Object.values(value)) {
      if (RepeatedBinary.isObject(item)) pending.push(item);
    }
  }

  private static isObject(value: unknown): value is object {
    return typeof value === 'object' && value !== null;
  }

  private static isBinary(value: object): boolean {
    return ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Blob;
  }
}
