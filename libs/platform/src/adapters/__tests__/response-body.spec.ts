import { ResponseBody } from '../response-body.ts';

describe('ResponseBody', () => {
  it('calls back only once its reader asks for more, so the bytes of a part may be reused', async () => {
    // Given: a reader that waits already, as Bun does for a fast client
    const sut = new ResponseBody(true, () => undefined);
    const reader = sut.stream?.getReader();
    const callback = jest.fn();
    const first = reader?.read();

    // When
    sut.write(Buffer.from('part'), callback);
    await first;
    await Bun.sleep(1);

    const callsBefore = callback.mock.calls.length;

    const second = reader?.read();

    await Bun.sleep(1);
    sut.end();
    await second;

    // Then
    expect(callsBefore).toBe(0);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('drops the parts of an answer that has no body, without waiting', async () => {
    // Given
    const sut = new ResponseBody(false, () => undefined);

    // When
    const written = new Promise((resolve) => {
      sut.write(Buffer.from('part'), resolve);
    });

    // Then
    expect(sut.stream).toBeNull();
    await expect(written).resolves.toBeFalsy();
  });
});
