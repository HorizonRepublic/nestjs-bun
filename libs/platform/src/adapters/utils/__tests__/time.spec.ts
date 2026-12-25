import { Time } from '../time.ts';

describe('Time', () => {
  it.each([
    [{ seconds: 1 }, 1000],
    [{ minutes: 1 }, 60_000],
    [{ hours: 1 }, 3_600_000],
    [{ days: 1 }, 86_400_000],
    [{ days: 365, hours: 6 }, 31_557_600_000],
    [{ minutes: 1, seconds: 30 }, 90_000],
  ])('should give %p in milliseconds', (span, expected) => {
    // When
    const actual = Time.toMs(span);

    // Then
    expect(actual).toBe(expected);
  });

  it('should know a second', () => {
    // Then
    expect(Time.second).toBe(1000);
  });
});
