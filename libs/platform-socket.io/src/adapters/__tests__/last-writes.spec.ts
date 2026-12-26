import type { LeavingSocket } from '../../types/engine.ts';
import { LastWrites } from '../last-writes.ts';

// Reads nothing, so it answers no ping and never takes what waits
const openSilent = (buffered: number): { socket: LeavingSocket; closed: string[] } => {
  const closed: string[] = [];

  return {
    closed,
    socket: {
      readyState: 1,
      getBufferedAmount: () => buffered,
      ping: () => 0,
      close: (): void => {
        closed.push('closed');
      },
    },
  };
};

describe('LastWrites', () => {
  it.each([0, 5_000_000])(
    'lets go of a silent client with %d bytes, however long the server may take',
    async (buffered) => {
      // Given
      const sut = new LastWrites(20);
      const { socket, closed } = openSilent(buffered);

      // When
      sut.hurry(Number.POSITIVE_INFINITY);
      sut.leave(socket);

      const isBusy = sut.isBusy;

      await sut.isOver;

      // Then
      expect(isBusy).toBeTrue();
      expect(closed).toEqual(['closed']);
      expect(sut.isBusy).toBeFalse();
    },
  );

  it('closes at once where nothing waits and the server stays', () => {
    // Given
    const sut = new LastWrites();
    const { socket, closed } = openSilent(0);

    // When
    sut.leave(socket);

    // Then
    expect(closed).toEqual(['closed']);
    expect(sut.isBusy).toBeFalse();
  });

  it('keeps the earliest of several deadlines', async () => {
    // Given
    const sut = new LastWrites();
    const { socket, closed } = openSilent(1);

    sut.leave(socket);

    // When
    sut.hurry(performance.now());
    sut.hurry(Number.POSITIVE_INFINITY);
    await sut.isOver;

    // Then
    expect(closed).toEqual(['closed']);
  });
});
