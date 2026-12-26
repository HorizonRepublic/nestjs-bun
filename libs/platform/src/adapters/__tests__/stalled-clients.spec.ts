import { AsyncLocalStorage } from 'node:async_hooks';

import { StalledClients } from '../stalled-clients.ts';

describe('StalledClients', () => {
  const socket = { getBufferedAmount: jest.fn(() => 0) };
  const drop = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    drop.mockReset();
    socket.getBufferedAmount.mockReset().mockReturnValue(0);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('drops one that is behind and reads nothing', () => {
    // Given
    const sut = new StalledClients(100, 10_000, drop);

    sut.add(socket);
    socket.getBufferedAmount.mockReturnValue(101);

    // When / Then
    jest.advanceTimersByTime(10_500);
    expect(drop).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(drop).toHaveBeenCalledWith(socket);
    sut.remove(socket);
  });

  it.each<[string, (count: number) => number]>([
    [
      'reads a little, however much is sent to it meanwhile',
      (count): number => (count % 8 === 0 ? 500 : 501 + count),
    ],
    ['catches up in between', (count): number => (count % 8 === 0 ? 0 : 1000)],
  ])('keeps one that %s', (_what, measure) => {
    // Given
    const sut = new StalledClients(100, 10_000, drop);
    let count = 0;

    sut.add(socket);
    socket.getBufferedAmount.mockImplementation(() => measure(count++));

    // When
    jest.advanceTimersByTime(100_000);

    // Then
    expect(drop).not.toHaveBeenCalled();
    sut.remove(socket);
  });

  it('drops outside of the context of the client that came first', async () => {
    // Given
    jest.useRealTimers();
    socket.getBufferedAmount.mockReturnValue(101);

    const context = new AsyncLocalStorage<string>();
    const dropped = Promise.withResolvers<string | undefined>();

    const sut = new StalledClients(100, 50, () => {
      dropped.resolve(context.getStore());
    });

    // When
    context.run('the first', () => {
      sut.add(socket);
    });

    // Then
    expect(await dropped.promise).toBeUndefined();
    sut.remove(socket);
  });

  it('counts the time between the pauses of a busy process', () => {
    // Given
    const sut = new StalledClients(100, 10_000, drop);
    const now = jest.spyOn(performance, 'now');
    let time = 0;

    now.mockImplementation(() => time);
    sut.add(socket);
    socket.getBufferedAmount.mockReturnValue(101);

    // When: three seconds of every seven are lost
    for (let round = 0; round < 4; round++) {
      for (const step of [1000, 1000, 1000, 1000, 3000]) {
        time += step;
        jest.advanceTimersByTime(1000);
      }
    }

    // Then
    expect(drop).toHaveBeenCalled();
    now.mockRestore();
    sut.remove(socket);
  });

  it('does not count the time in which the process was busy', () => {
    // Given
    const sut = new StalledClients(100, 10_000, drop);
    const now = jest.spyOn(performance, 'now');

    now.mockReturnValue(0);
    sut.add(socket);
    socket.getBufferedAmount.mockReturnValue(101);

    // When: the next check comes 20 seconds late, then all are in time
    for (const time of [1000, 21_000, 22_000, 30_000]) {
      now.mockReturnValue(time);
      jest.advanceTimersByTime(1000);
    }

    // Then
    expect(drop).not.toHaveBeenCalled();
    now.mockRestore();
    sut.remove(socket);
  });

  it.each([
    ['at the size itself', 101, 10_000],
    ['with 0 ms', 100, 0],
  ])('drops nobody %s', (_what, size, timeout) => {
    // Given
    const sut = new StalledClients(size, timeout, drop);

    sut.add(socket);
    socket.getBufferedAmount.mockReturnValue(101);

    // When
    jest.advanceTimersByTime(100_000);

    // Then
    expect(drop).not.toHaveBeenCalled();
    sut.remove(socket);
  });

  it('looks at nobody once all have left', () => {
    // Given
    const sut = new StalledClients(100, 10_000, drop);

    sut.add(socket);

    // When
    sut.remove(socket);
    socket.getBufferedAmount.mockClear();
    jest.advanceTimersByTime(100_000);

    // Then
    expect(socket.getBufferedAmount).not.toHaveBeenCalled();
  });
});
