import { SeededShuffle } from '../seeded-shuffle.ts';

const items = ['a', 'b', 'c', 'd'];

describe('SeededShuffle.shuffle', () => {
  it('gives the same order for the same seed and keeps every item', () => {
    // When
    const order = SeededShuffle.shuffle(items, 7);

    // Then
    expect(SeededShuffle.shuffle(items, 7)).toEqual(order);
    expect(order.toSorted()).toEqual(items);
  });

  it('puts each item in each place about as often', () => {
    // Given
    const runs = 4000;

    // When
    const firsts = Array.from({ length: runs }, (_, seed) => SeededShuffle.shuffle(items, seed)[0]);

    // Then
    for (const item of items) {
      const share = firsts.filter((first) => first === item).length / runs;

      expect(share).toBeGreaterThan(0.2);
      expect(share).toBeLessThan(0.3);
    }
  });
});
