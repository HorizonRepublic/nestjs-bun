/** Orders that look random and come out the same for the same seed. */
export abstract class SeededShuffle {
  private static readonly increment = 0x6d_2b_79_f5;
  private static readonly range = 2 ** 32;

  /** Fisher-Yates over numbers of mulberry32. */
  public static shuffle<Item>(items: readonly Item[], seed: number): Item[] {
    const next = SeededShuffle.createGenerator(seed);
    const shuffled: Item[] = [];

    for (const item of items) {
      const place = Math.floor(next() * (shuffled.length + 1));

      shuffled.splice(place, 0, item);
    }

    return shuffled;
  }

  private static createGenerator(seed: number): () => number {
    let state = Math.trunc(seed);

    return () => {
      state = Math.trunc(state + SeededShuffle.increment);

      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

      return ((mixed ^ (mixed >>> 14)) >>> 0) / SeededShuffle.range;
    };
  }
}
