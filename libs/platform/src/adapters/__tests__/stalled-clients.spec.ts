import { StalledClients } from '../stalled-clients.ts';

describe('StalledClients', () => {
  const socket = { getBufferedAmount: jest.fn(() => 0) };
  const drop = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    drop.mockReset();
    socket.getBufferedAmount.mockReturnValue(0);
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
    jest.advanceTimersByTime(12_000);
    expect(drop).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(drop).toHaveBeenCalledWith(socket);
    sut.remove(socket);
  });

  it.each<[string, (sut: StalledClients<typeof socket>) => void]>([
    [
      'reads a part now and then, however far behind',
      (sut): void => {
        sut.noteRead(socket);
      },
    ],
    [
      'catches up in between',
      (): void => {
        socket.getBufferedAmount.mockReturnValueOnce(0);
      },
    ],
  ])('keeps one that %s', (_what, act) => {
    // Given
    const sut = new StalledClients(100, 10_000, drop);

    sut.add(socket);
    socket.getBufferedAmount.mockReturnValue(101);

    // When
    for (let count = 0; count < 10; count++) {
      jest.advanceTimersByTime(7500);
      act(sut);
    }

    // Then
    expect(drop).not.toHaveBeenCalled();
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
