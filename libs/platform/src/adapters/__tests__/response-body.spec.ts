import { ResponseBody } from '../response-body.ts';

const openBody = (): { sut: ResponseBody; stream: ReadableStream<Uint8Array> } => {
  const bodies: unknown[] = [];

  const sut = new ResponseBody((body) => {
    bodies.push(body);
  });

  sut.open();

  const [stream] = bodies;

  if (!(stream instanceof ReadableStream)) throw new TypeError('The body is no stream');

  return { sut, stream };
};

describe('ResponseBody', () => {
  it('calls back only once its reader asks for more, so the bytes of a part may be reused', async () => {
    // Given: a reader that waits already, as Bun does for a fast client
    const { sut, stream } = openBody();
    const reader = stream.getReader();
    const callback = jest.fn();
    const first = reader.read();

    // When
    sut.write(Buffer.from('part'), callback);
    await first;
    await Bun.sleep(1);

    const callsBefore = callback.mock.calls.length;

    const second = reader.read();

    await Bun.sleep(1);
    sut.end();
    await second;

    // Then
    expect(callsBefore).toBe(0);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('drops the parts of an answer that has no body, without waiting', async () => {
    // Given
    const sut = new ResponseBody(null);

    // When
    const written = new Promise((resolve) => {
      sut.write(Buffer.from('part'), resolve);
    });

    // Then
    expect(sut.isSent).toBeFalse();
    await expect(written).resolves.toBeFalsy();
  });

  it('throws the error of a callback again, outside of the stream it would end', async () => {
    // Given
    const tasks: (() => void)[] = [];

    const queue = jest.spyOn(globalThis, 'queueMicrotask').mockImplementation((task) => {
      tasks.push(task);
    });

    const { sut, stream } = openBody();
    const text = new Response(stream).text();

    // When
    sut.write('first ', () => {
      throw new RangeError('of the application');
    });

    await Bun.sleep(5);
    queue.mockRestore();
    sut.end('last');

    // Then
    expect(await text).toBe('first last');
    expect(tasks).toHaveLength(1);
    expect(() => tasks[0]?.()).toThrow('of the application');
  });
});
