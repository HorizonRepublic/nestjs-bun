import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { BunAdapter } from '../bun.adapter.ts';
import { TimeLimits } from '../utils/time-limits.ts';

describe('TimeLimits', () => {
  it('has defaults, also for an option that is undefined', () => {
    // Given
    const unset: object = { idleTimeout: undefined };

    // When
    const sut = new TimeLimits(unset);

    // Then
    expect([sut.idle, sut.body, sut.download]).toEqual([10, 60, 120]);
  });

  it.each([
    [0, 0, 0],
    [1, 1, 120],
    [1500, 2, 120],
    [255_000, 255, 255],
  ])('counts %d ms of idleTimeout as %d s, and %d s for a file', (ms, idle, download) => {
    // When
    const sut = new TimeLimits({ idleTimeout: ms });

    // Then
    expect([sut.idle, sut.download]).toEqual([idle, download]);
  });

  it.each([-1, 255_001, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses %d ms, which Bun cannot count',
    (ms) => {
      expect(() => new BunAdapter({ idleTimeout: ms })).toThrow(InvalidAdapterOptionError);
      expect(() => new BunAdapter({ bodyTimeout: ms })).toThrow('bodyTimeout');
    },
  );
});
