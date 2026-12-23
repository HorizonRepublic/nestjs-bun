import { AsyncLocalStorage } from 'node:async_hooks';

import { Subject } from 'rxjs';

import type { QueueSocket } from '../../types/socket.ts';
import { MessageQueue } from '../message-queue.ts';
import { WsLimits } from '../utils/ws-limits.ts';

describe('MessageQueue', () => {
  const socket = {
    readyState: 1,
    send: jest.fn(() => 1),
    getBufferedAmount: jest.fn(() => 0),
    ping: jest.fn(() => 1),
    pause: jest.fn(),
    resume: jest.fn(),
    terminate: jest.fn(),
  } satisfies QueueSocket;

  let sut: MessageQueue;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    sut = new MessageQueue(socket, new WsLimits({}).parse, 1, 2 ** 24);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('pings a client it does not read from, as only that tells whether it is there', () => {
    // When
    sut.hold();
    jest.advanceTimersByTime(11_000);

    // Then
    expect(socket.ping).toHaveBeenCalledTimes(2);
    sut.release();
    jest.advanceTimersByTime(11_000);
    expect(socket.ping).toHaveBeenCalledTimes(2);
  });

  it('pings no client that has left', () => {
    // Given
    sut.hold();

    // When
    sut.abandon();
    jest.advanceTimersByTime(11_000);

    // Then
    expect(socket.ping).not.toHaveBeenCalled();
  });

  it('reads on only when a client has read most of what waits for it', () => {
    // Given
    sut.bind(new Map());
    const mebibyte = 2 ** 20;

    socket.getBufferedAmount.mockReturnValueOnce(3 * mebibyte).mockReturnValueOnce(2 * mebibyte);
    sut.checkBuffer();

    // When: a part of it is out
    sut.checkBuffer();

    // Then
    expect(socket.pause).toHaveBeenCalledTimes(1);
    expect(socket.resume).not.toHaveBeenCalled();
    sut.checkBuffer();
    expect(socket.resume).toHaveBeenCalledTimes(1);
  });

  it('drops a client that reads nothing while too much waits for it', () => {
    // Given
    sut.hold();
    socket.getBufferedAmount.mockReturnValueOnce(2 ** 25).mockReturnValueOnce(2 ** 25);

    // When / Then
    jest.advanceTimersByTime(5000);
    expect(socket.terminate).not.toHaveBeenCalled();
    jest.advanceTimersByTime(5000);
    expect(socket.terminate).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['reads, if slowly', [2 ** 25, 2 ** 25 - 1, 2 ** 25 - 2]],
    ['has not much to read', [2 ** 24, 2 ** 24, 2 ** 24]],
  ])('keeps a client that %s', (_what, amounts) => {
    // Given
    sut.hold();
    for (const amount of amounts) socket.getBufferedAmount.mockReturnValueOnce(amount);

    // When
    jest.advanceTimersByTime(15_000);

    // Then
    expect(socket.terminate).not.toHaveBeenCalled();
    expect(socket.ping).toHaveBeenCalledTimes(3);
  });

  it('drops a client that has missed an answer', async () => {
    // Given
    const answered = Promise.withResolvers<void>();

    socket.send.mockReturnValueOnce(0);
    socket.terminate.mockImplementationOnce(answered.resolve);

    sut.bind(new Map([['ask', (): Promise<string> => Promise.resolve('answer')]]));

    // When
    sut.push('{"event":"ask"}');
    await answered.promise;

    // Then
    expect(socket.send).toHaveBeenCalledWith('"answer"');
    expect(socket.terminate).toHaveBeenCalledTimes(1);
  });

  it('handles a waiting message in the context it came in', async () => {
    // Given
    const context = new AsyncLocalStorage<string>();
    const seen: unknown[] = [];
    const first = Promise.withResolvers<void>();

    const callback = async (): Promise<void> => {
      seen.push(context.getStore());
      await first.promise;
    };

    sut.bind(new Map([['a', callback]]));

    for (const name of ['first', 'second']) {
      context.run(name, () => {
        sut.push('{"event":"a"}');
      });
    }

    // When
    first.resolve();
    await first.promise;
    jest.useRealTimers();
    await Bun.sleep(1);

    // Then
    expect(seen).toEqual(['first', 'second']);
  });

  it('follows no stream for a client that left while its handler ran', async () => {
    // Given
    const answers = new Subject();
    const handler = Promise.withResolvers<Subject<unknown>>();
    const leaving = { ...socket, isGone: false };

    Object.defineProperty(leaving, 'readyState', { get: () => (leaving.isGone ? 3 : 1) });

    sut = new MessageQueue(leaving, new WsLimits({}).parse, 1, 2 ** 24);
    sut.bind(new Map([['a', (): Promise<Subject<unknown>> => handler.promise]]));
    sut.push('{"event":"a"}');

    // When
    leaving.isGone = true;
    sut.abandon();
    handler.resolve(answers);
    jest.useRealTimers();
    await Bun.sleep(1);

    // Then
    expect(answers.observed).toBe(false);
  });
});
