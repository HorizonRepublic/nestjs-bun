/**
 * Paths that may be static routes, told by their length and two characters.
 *
 * Why: the static map hashes the whole path, in vain for a dynamic one, and
 * most dynamic paths fail this cheaper check first.
 */
export class StaticPathFilter {
  private static readonly size = 4096;
  private static readonly mask = StaticPathFilter.size - 1;
  private static readonly lengthFactor = 31;
  private static readonly firstFactor = 7;

  // The text after the leading "/"
  private static readonly firstIndex = 1;

  private readonly marks = new Uint8Array(StaticPathFilter.size);

  public add(path: string): void {
    this.marks[StaticPathFilter.slot(path)] = 1;
  }

  /** False only for a path no added one equals. */
  public mayHave(path: string): boolean {
    return this.marks[StaticPathFilter.slot(path)] === 1;
  }

  private static slot(path: string): number {
    const { length } = path;
    const first = path.charCodeAt(StaticPathFilter.firstIndex) | 0;
    const last = path.charCodeAt(length - 1) | 0;

    return (
      (Math.imul(length, StaticPathFilter.lengthFactor) +
        Math.imul(first, StaticPathFilter.firstFactor) +
        last) &
      StaticPathFilter.mask
    );
  }
}
