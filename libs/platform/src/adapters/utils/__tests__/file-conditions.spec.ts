import type { ByteRange } from '../../../types/send-file.ts';
import { FileConditions } from '../file-conditions.ts';

const version = { etag: '"a"', lastModified: 'Fri, 02 Jan 2026 03:04:05 GMT' };

describe('FileConditions', () => {
  it.each<[string, ByteRange | null | undefined]>([
    ['bytes=0-4', { start: 0, end: 4 }],
    [' bytes = \t2 \t- \t 4 ', { start: 2, end: 4 }],
    ['bytes=  7 - ', { start: 7, end: 9 }],
    ['bytes= - 3 ', { start: 7, end: 9 }],
    ['bytes= 0-1 , 2-3 ', { start: 0, end: 3 }],
    ['bytes= - ', undefined],
    ['bytes=1 2-3', undefined],
    ['bytes=1-2 3', undefined],
    ['bytes=12-', null],
  ])('reads %j', (range, expected) => {
    // When
    const actual = FileConditions.readRange({ range }, version, 10);

    // Then
    expect(actual).toEqual(expected);
  });

  // As long as a header may be: the time must not grow with more than its length
  it.each([
    ['spaces around a dash', `bytes=${' '.repeat(5000)}-${' '.repeat(10_000)}x`],
    ['spaces only', `bytes=${' '.repeat(15_000)}x`],
    ['digits', `bytes=${'1'.repeat(7000)}-${'1'.repeat(7000)}x`],
    ['commas', `bytes=${','.repeat(15_000)}`],
  ])('takes no time for a range of %s', (_what, range) => {
    // Given
    const startedAt = performance.now();

    // When
    const actual = FileConditions.readRange({ range }, version, 10);

    // Then
    expect(actual).toBeUndefined();
    expect(performance.now() - startedAt).toBeLessThan(100);
  });
});
