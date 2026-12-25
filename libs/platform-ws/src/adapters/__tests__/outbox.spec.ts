import { AsyncLocalStorage } from 'node:async_hooks';

import { Logger } from '@nestjs/common';

import { BacklogWatch } from '../backlog-watch.ts';
import { Outbox } from '../outbox.ts';

// Those that are called soon come in it
const nextRound = (): Promise<unknown> => new Promise(setImmediate);

describe('Outbox', () => {
  const socket = { size: 0, getBufferedAmount: (): number => socket.size, send: jest.fn(() => -1) };

  it('calls back in the order of the messages when a send empties what waits', async () => {
    // Given
    const sut = new Outbox(socket, new BacklogWatch());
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
    await nextRound();

    // Then
    expect(order).toEqual(['first', 'second']);
  });

  it('keeps the order when the client reads all before the next round', async () => {
    // Given
    const sut = new Outbox(socket, new BacklogWatch());
    const order: string[] = [];

    socket.size = 1000;
    sut.callOnceRead(() => order.push('first'));

    socket.send.mockImplementationOnce(() => {
      socket.size = 100;

      return -1;
    });

    socket.size = 0;

    // When
    sut.send('x');
    sut.callOnceRead(() => order.push('second'));
    socket.size = 0;
    sut.settle();
    await nextRound();

    // Then
    expect(order).toEqual(['first', 'second']);
  });

  it('calls back while a client reads as much as is sent to it', async () => {
    // Given
    const sut = new Outbox(socket, new BacklogWatch());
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
    await nextRound();
    expect(callback).not.toHaveBeenCalled();
    sut.send('x');
    socket.size -= 100;
    sut.send('x');
    expect(callback).not.toHaveBeenCalled();
    await nextRound();
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('logs a callback that fails outside of the context of another client', async () => {
    // Given
    const context = new AsyncLocalStorage<string>();
    const watch = new BacklogWatch();
    const seen = Promise.withResolvers<unknown>();

    const errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {
      seen.resolve(context.getStore());
    });

    socket.size = 1000;

    // When
    context.run('first', () => {
      new Outbox({ ...socket, getBufferedAmount: (): number => 1000 }, watch).callOnceRead(
        () => undefined,
      );
    });

    context.run('second', () => {
      new Outbox(socket, watch).callOnceRead(() => {
        throw new RangeError('the callback broke');
      });
    });

    socket.size = 0;

    // Then
    expect(await seen.promise).toBeUndefined();
    errors.mockRestore();
  });
});
