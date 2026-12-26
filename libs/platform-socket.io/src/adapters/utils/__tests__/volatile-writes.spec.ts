import type { VolatileClient } from '../../../types/engine.ts';
import { VolatileWrites } from '../volatile-writes.ts';

describe('VolatileWrites', () => {
  const written: unknown[] = [];
  let buffered = 0;
  let sut: VolatileClient;

  beforeEach(() => {
    written.length = 0;
    buffered = 0;

    // Each write fills the buffer, as for a client that does not read
    sut = {
      transport: { socket: { getBufferedAmount: (): number => buffered } },
      write: (data): void => {
        written.push(data);
        buffered += 1;
      },
    };

    VolatileWrites.dropFor(sut);
  });

  it('writes all parts of a message that has begun, and none of the next', () => {
    // Given
    const [first, second] = [{ volatile: true }, { volatile: true }];

    // When
    sut.write('a1', first);
    sut.write('a2', first);
    sut.write('b1', second);
    buffered = 0;
    sut.write('b2', second);

    // Then
    expect(written).toEqual(['a1', 'a2']);
  });

  it('writes what is not volatile, whatever waits', () => {
    // When
    sut.write('a');
    sut.write('b', {});
    sut.write('c', { volatile: false });

    // Then
    expect(written).toEqual(['a', 'b', 'c']);
  });
});
