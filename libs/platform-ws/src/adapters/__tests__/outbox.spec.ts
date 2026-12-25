import { Outbox } from '../outbox.ts';

describe('Outbox', () => {
  const socket = { size: 0, getBufferedAmount: (): number => socket.size, send: jest.fn(() => -1) };

  it('calls back in the order of the messages when a send empties what waits', async () => {
    // Given
    const sut = new Outbox(socket);
    const order: string[] = [];

    socket.size = 1000;
    sut.callOnceRead(() => order.push('first'));

    socket.send.mockImplementationOnce(() => {
      socket.size = 0;

      return 1;
    });

    // When
    sut.send('x');
    sut.callSoon(() => order.push('second'));
    await Bun.sleep(1);

    // Then
    expect(order).toEqual(['first', 'second']);
  });

  it('calls back while a client reads as much as is sent to it', async () => {
    // Given
    const sut = new Outbox(socket);
    const callback = jest.fn();

    socket.size = 1000;

    socket.send.mockImplementation(() => {
      socket.size += 100;

      return -1;
    });

    sut.callOnceRead(callback);

    // When
    for (let count = 0; count < 9; count++) {
      sut.send('x');
      socket.size -= 100;
    }

    // Then
    await Bun.sleep(1);
    expect(callback).not.toHaveBeenCalled();
    sut.send('x');
    socket.size -= 100;
    sut.send('x');
    expect(callback).not.toHaveBeenCalled();
    await Bun.sleep(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
