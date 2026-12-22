import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';

/** Reads sizes such as "100kb", in the units of the bytes package. */
export abstract class ByteSize {
  private static readonly pattern = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb|pb)?$/i;

  private static readonly units: ReadonlyMap<string, number> = new Map([
    ['b', 1],
    ['kb', 2 ** 10],
    ['mb', 2 ** 20],
    ['gb', 2 ** 30],
    ['tb', 2 ** 40],
    ['pb', 2 ** 50],
  ]);

  /** Throws for anything else: a bad limit must not turn the check off. */
  public static parse(option: string, size: unknown): number {
    if (typeof size === 'number' && size >= 0) return size;

    const [, amount, unit = 'b'] =
      ByteSize.pattern.exec(typeof size === 'string' ? size.trim() : '') ?? [];

    if (amount === undefined) {
      throw new InvalidAdapterOptionError(option, size, 'bytes from 0, or a size such as "100kb"');
    }

    return Math.floor(Number(amount) * (ByteSize.units.get(unit.toLowerCase()) ?? 1));
  }
}
