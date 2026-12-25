import { Readable } from 'node:stream';

import { heapStats } from 'bun:jsc';

import { BodyReader } from '../body-reader.ts';

describe('BodyReader', () => {
  it('keeps the bytes of a shared body, not the parts a client has cut it into', async () => {
    // Given
    const count = 50_000;
    const measured = Promise.withResolvers<number>();
    let sent = 0;

    const source = new Readable({
      read(): void {
        if (sent < count) {
          this.push(Buffer.from([sent++ % 256]));

          return;
        }

        Bun.gc(true);
        measured.resolve(heapStats().objectCount - before);
        this.push(null);
      },
    });

    Bun.gc(true);

    const before = heapStats().objectCount;

    // When
    const sut = await BodyReader.readShared(
      Object.assign(source, { receivedSize: count }),
      null,
      count,
    );

    // Then
    expect(sut.length).toBe(count);
    expect(sut[300]).toBe(300 % 256);
    expect(await measured.promise).toBeLessThan(count / 5);
  });
});
