import { AsyncLocalStorage } from 'node:async_hooks';

import { Subject } from 'rxjs';

import type { BunWsAdapterOptions } from '../../types/options.ts';
import type { QueueSocket } from '../../types/socket.ts';
import { BacklogWatch } from '../backlog-watch.ts';
import { MessageQueue } from '../message-queue.ts';
import { Outbox } from '../outbox.ts';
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

  const create = (options: BunWsAdapterOptions, client: QueueSocket = socket): MessageQueue =>
    new MessageQueue(client, new WsLimits(options), new Outbox(client, new BacklogWatch()));

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    sut = create({ maxConcurrentMessages: 1, idleTimeout: 20_000 });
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

  describe('with an answer the client has not read', () => {
    const mebibyte = 2 ** 20;

    beforeEach(async () => {
      jest.useRealTimers();
      socket.send.mockReturnValueOnce(-1);
      socket.getBufferedAmount.mockReturnValue(3 * mebibyte);

      sut.bind(new Map([['ask', (): Promise<string> => Promise.resolve('answer')]]));
      sut.push('{"event":"ask"}');
      await new Promise(setImmediate);
    });

    afterEach(() => {
      sut.abandon();
      socket.getBufferedAmount.mockReturnValue(0);
    });

    it('reads on only when the client has read most of what waits for it', () => {
      // When: a part of it is out
      socket.getBufferedAmount.mockReturnValue(2 * mebibyte);
      sut.catchUp();

      // Then
      expect(socket.pause).toHaveBeenCalledTimes(1);
      expect(socket.resume).not.toHaveBeenCalled();
      socket.getBufferedAmount.mockReturnValue(mebibyte);
      sut.catchUp();
      expect(socket.resume).toHaveBeenCalledTimes(1);
    });

    it('reads on also when Bun does not tell that the client has read', async () => {
      // Given
      const isResumed = new Promise((resolve) => {
        socket.resume.mockImplementationOnce(() => {
          resolve(undefined);
        });
      });

      // When
      socket.getBufferedAmount.mockReturnValue(mebibyte);

      // Then
      await isResumed;
      expect(socket.resume).toHaveBeenCalledTimes(1);
    });
  });

  describe.each([
    ['little', 100],
    ['more than maxSendBufferSize', 2 ** 28],
  ])('with %s waiting for a client', (_size, waiting) => {
    beforeEach(() => {
      sut.hold();
      socket.getBufferedAmount.mockReturnValue(waiting);
    });

    afterEach(() => {
      socket.getBufferedAmount.mockReturnValue(0);
    });

    it('drops one that reads nothing for idleTimeout', () => {
      jest.advanceTimersByTime(20_000);
      expect(socket.terminate).not.toHaveBeenCalled();
      jest.advanceTimersByTime(5000);
      expect(socket.terminate).toHaveBeenCalledTimes(1);
    });

    it('keeps one that reads now and then', () => {
      // When
      for (let count = 0; count < 5; count++) {
        jest.advanceTimersByTime(15_000);
        socket.getBufferedAmount.mockReturnValue(waiting - count - 1);
      }

      // Then
      expect(socket.terminate).not.toHaveBeenCalled();
      expect(socket.ping).toHaveBeenCalledTimes(15);
    });

    it.each([
      [
        'has read just before a check',
        (): void => {
          socket.getBufferedAmount.mockReturnValue(waiting - 1);
        },
      ],
      [
        'was paused again just before a check',
        (): void => {
          sut.release();
          sut.hold();
        },
      ],
    ])('gives one that %s the whole idleTimeout', (_what, act) => {
      // Given
      jest.advanceTimersByTime(14_900);
      act();

      // When
      jest.advanceTimersByTime(19_900);

      // Then
      expect(socket.terminate).not.toHaveBeenCalled();
      jest.advanceTimersByTime(5200);
      expect(socket.terminate).toHaveBeenCalled();
    });

    it('starts to count when so much waits, and not when it is paused', () => {
      // Given
      socket.getBufferedAmount.mockReturnValue(0);
      jest.advanceTimersByTime(64_900);

      // When
      socket.getBufferedAmount.mockReturnValue(waiting);
      jest.advanceTimersByTime(19_900);

      // Then
      expect(socket.terminate).not.toHaveBeenCalled();
    });

    it('keeps one of which Bun tells that it reads', () => {
      // When
      for (let count = 0; count < 5; count++) {
        jest.advanceTimersByTime(15_000);
        sut.catchUp();
      }

      // Then
      expect(socket.terminate).not.toHaveBeenCalled();
    });

    it('keeps one that reads as much as others broadcast to it', () => {
      // When: Bun tells nothing, and the size is the same whenever a ping goes out
      for (let count = 0; count < 200; count++) {
        socket.getBufferedAmount.mockReturnValue(waiting - 50);
        jest.advanceTimersByTime(100);
        socket.getBufferedAmount.mockReturnValue(waiting);
        jest.advanceTimersByTime(100);
      }

      // Then
      expect(socket.terminate).not.toHaveBeenCalled();
    });

    it('drops one after two minutes without an idleTimeout, as it may have left unseen', () => {
      // Given
      sut.abandon();
      sut = create({ idleTimeout: 0 });
      sut.hold();

      // When
      jest.advanceTimersByTime(119_000);

      // Then
      expect(socket.terminate).not.toHaveBeenCalled();
      jest.advanceTimersByTime(10_000);
      expect(socket.terminate).toHaveBeenCalled();
    });

    it('gives one as long as stalledTimeout when that is more', () => {
      // Given
      sut.abandon();
      sut = create({ idleTimeout: 0, stalledTimeout: 300_000 });
      sut.hold();

      // When
      jest.advanceTimersByTime(299_000);

      // Then
      expect(socket.terminate).not.toHaveBeenCalled();
      jest.advanceTimersByTime(10_000);
      expect(socket.terminate).toHaveBeenCalled();
    });

    it('drops nobody without both limits', () => {
      // Given
      sut.abandon();
      sut = create({ idleTimeout: 0, stalledTimeout: 0 });
      sut.hold();

      // When
      jest.advanceTimersByTime(600_000);

      // Then
      expect(socket.terminate).not.toHaveBeenCalled();
    });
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

    sut = create({ maxConcurrentMessages: 1, idleTimeout: 20_000 }, leaving);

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
