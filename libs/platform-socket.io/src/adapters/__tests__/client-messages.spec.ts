import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';

import { Logger } from '@nestjs/common';

import { concat, NEVER, Observable, of, range, Subject, tap, throwError } from 'rxjs';

import type { IoClient, IoMessageHandler } from '../../types/messages.ts';
import type { BunIoAdapterOptions } from '../../types/options.ts';
import { BunIoAdapter } from '../bun-io-adapter.ts';
import { ClientMessages } from '../client-messages.ts';

/** A client of the "socket.io" package, without a connection. */
class FakeClient extends EventEmitter {
  public readonly sent: unknown[][] = [];
  public connected = true;

  public disconnect(): void {
    this.connected = false;
    this.receive('disconnect');
  }

  public override emit(event: string, ...values: unknown[]): boolean {
    if (event === 'refused') throw new TypeError('cannot be sent');

    this.sent.push([event, ...values]);

    return true;
  }

  public receive(event: string, ...values: unknown[]): void {
    super.emit(event, ...values);
  }

  public asClient(): IoClient {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- all the adapter uses
    return this as unknown as IoClient;
  }
}

const settle = (): Promise<void> => Bun.sleep(0);

const buildHandler = (callback: (...values: unknown[]) => unknown): IoMessageHandler => ({
  message: 'say',
  methodName: 'say',
  isAckHandledManually: false,
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what Nest hands over
  callback: callback as IoMessageHandler['callback'],
});

const connect = (
  callback: (...values: unknown[]) => unknown,
  options: BunIoAdapterOptions = {},
): FakeClient => {
  const client = new FakeClient();

  new BunIoAdapter(undefined, options).bindMessageHandlers(
    client.asClient(),
    [buildHandler(callback)],
    () => NEVER,
  );

  return client;
};

describe('Messages of BunIoAdapter', () => {
  let logError: ReturnType<typeof jest.spyOn>;
  let logWarning: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    logError = jest.spyOn(Logger.prototype, 'error').mockReturnValue(undefined);
    logWarning = jest.spyOn(Logger.prototype, 'warn').mockReturnValue(undefined);
  });

  afterEach(() => {
    logError.mockRestore();
    logWarning.mockRestore();
  });

  it('sends an event, or acknowledges with any other answer', async () => {
    // Given
    const answers = [{ event: 'told', data: 1 }, 0, null, { event: '', data: 2 }];
    const acknowledge = jest.fn();
    const client = connect(async (index) => answers[Number(index)]);

    // When
    for (const index of answers.keys()) client.receive('say', index, acknowledge);

    await settle();

    // Then
    expect(client.sent).toEqual([['told', 1]]);
    expect(acknowledge.mock.calls).toEqual([[0], [{ event: '', data: 2 }]]);
    expect(logError).not.toHaveBeenCalled();
  });

  it('handles as many at once as it may, the others in order and in their own context', async () => {
    // Given
    const store = new AsyncLocalStorage<string>();
    const handled: unknown[] = [];
    const releases: (() => void)[] = [];

    const client = connect(
      (text) => {
        handled.push([text, store.getStore()]);

        return new Promise<void>((resolve) => {
          releases.push(resolve);
        });
      },
      { maxConcurrentMessages: 1 },
    );

    // When
    for (const text of ['one', 'two', 'three']) {
      store.run(`context of ${text}`, () => {
        client.receive('say', text);
      });
    }

    // Then
    expect(handled).toEqual([['one', 'context of one']]);

    releases[0]?.();
    await settle();
    expect(handled).toHaveLength(2);
    releases[1]?.();
    await settle();

    expect(handled.slice(1)).toEqual([
      ['two', 'context of two'],
      ['three', 'context of three'],
    ]);
  });

  it('disconnects a client with too many waiting, which are not handled then', async () => {
    // Given
    const { promise, resolve } = Promise.withResolvers<string>();
    const handle = jest.fn(() => promise);
    const client = connect(handle, { maxConcurrentMessages: 1, maxWaitingMessages: 2 });

    // When
    for (const text of ['one', 'two', 'three']) client.receive('say', text);

    const wasConnected = client.connected;

    client.receive('say', 'four');
    resolve('late');
    await settle();

    // Then
    expect(wasConnected).toBe(true);
    expect(client.connected).toBe(false);
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('fills and empties its queue again and again, without losing a message', async () => {
    // Given
    const handled: unknown[] = [];

    const client = connect(
      async (text) => {
        handled.push(text);
        await settle();
      },
      { maxConcurrentMessages: 1, maxWaitingMessages: 2 },
    );

    // When
    for (let i = 0; i < 9; i += 3) {
      for (const text of [i, i + 1, i + 2]) client.receive('say', text);

      // oxlint-disable-next-line no-await-in-loop -- one round after the other
      await Bun.sleep(10);
    }

    // Then
    expect(handled).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(client.connected).toBe(true);
  });

  it('keeps the order when a message comes while those before it are started', async () => {
    // Given
    const { promise, resolve } = Promise.withResolvers<void>();
    const handled: unknown[] = [];

    const client = connect(
      (text) => {
        handled.push(text);

        if (text === 'one') return promise;
        if (text === 'two') client.receive('say', 'four');

        throw new TypeError('ends at once');
      },
      { maxConcurrentMessages: 1 },
    );

    for (const text of ['one', 'two', 'three']) client.receive('say', text);

    // When
    resolve();
    await settle();

    // Then
    expect(handled).toEqual(['one', 'two', 'three', 'four']);
  });

  it('goes on after handlers that fail at once, however many wait', async () => {
    // Given
    const total = 9000;
    const { promise, resolve } = Promise.withResolvers<void>();
    let handled = 0;

    const client = connect(
      () => {
        handled++;

        if (handled === 1) return promise;

        throw new TypeError('failed');
      },
      { maxConcurrentMessages: 1 },
    );

    // When
    for (let i = 0; i < total; i++) client.receive('say', i);

    resolve();
    await settle();

    // Then
    expect(handled).toBe(total);
    expect(logError).toHaveBeenCalledTimes(total - 1);
  });

  it('sends what a stream brings, up to its error', async () => {
    // Given
    const acknowledge = jest.fn();
    const failure = new TypeError('broken');

    const client = connect(async () =>
      concat(
        of({ event: 'told', data: 1 }, null, 'text'),
        throwError(() => failure),
      ),
    );

    // When
    client.receive('say', acknowledge);
    await settle();

    // Then
    expect(client.sent).toEqual([['told', 1]]);
    expect(acknowledge.mock.calls).toEqual([['text']]);
    expect(logError).toHaveBeenCalledWith(failure);
  });

  it('ends the streams of a client that leaves, also one that begins later', async () => {
    // Given
    const { promise, resolve } = Promise.withResolvers<void>();
    const begun: unknown[] = [];
    const ended: unknown[] = [];

    const client = connect(async (name) => {
      if (name === 'late') await promise;

      return new Observable(() => {
        begun.push(name);

        return (): void => {
          ended.push(name);
        };
      });
    });

    client.receive('say', 'early');
    client.receive('say', 'late');
    await settle();

    // When
    client.disconnect();
    resolve();
    await settle();

    // Then
    expect(begun).toEqual(['early']);
    expect(client.listenerCount('say')).toBe(0);
    expect(ended).toEqual(['early']);
  });

  it('forgets a stream that has ended', async () => {
    // Given
    const sut = new ClientMessages(new FakeClient().asClient(), {
      maxConcurrentMessages: 1,
      maxWaitingMessages: 1,
      logger: new Logger(),
      mapPayload: (data): { data: unknown } => ({ data }),
      onOverflow: jest.fn(),
    });

    const answers = new Subject<string>();
    const isDone = sut.follow(answers, jest.fn());

    expect(sut['streams'].size).toBe(1);

    // When
    answers.complete();
    await isDone;

    // Then
    expect(sut['streams'].size).toBe(0);
  });

  it('ends a stream that makes its client leave', async () => {
    // Given
    let brought = 0;

    const client = connect(async () =>
      range(1, 100).pipe(
        tap((index) => {
          brought = index;

          if (index === 3) client.disconnect();
        }),
      ),
    );

    // When
    client.receive('say');
    await settle();

    // Then
    expect(brought).toBe(3);
  });

  it('sends nothing to a client that has left, nor logs what failed for it', async () => {
    // Given
    const { promise, resolve } = Promise.withResolvers<void>();

    const handle = jest.fn(async (isFailing: unknown) => {
      await promise;

      if (isFailing) throw new TypeError('too late');

      return { event: 'told' };
    });

    const client = connect(handle);

    client.receive('say', false);
    client.receive('say', true);

    // When
    client.disconnect();
    client.receive('say', true);
    resolve();
    await settle();

    // Then
    expect(handle).toHaveBeenCalledTimes(2);
    expect(client.sent).toEqual([]);
    expect(logError).not.toHaveBeenCalled();
  });

  it('logs an answer that cannot be sent and goes on', async () => {
    // Given
    const client = connect(async (event) => of({ event, data: 1 }));

    // When
    client.receive('say', 'refused');
    client.receive('say', 'told');
    await settle();

    // Then
    expect(client.sent).toEqual([['told', 1]]);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  describe('with binary data', () => {
    const bytes = Buffer.from('bytes');
    const shared = { list: [1] };
    const blob = new Blob(['bytes']);

    it.each([
      ['a value alone', [bytes]],
      ['two values', [{ first: bytes, second: Buffer.from('bytes') }]],
      ['an object that comes twice', [shared, shared]],
    ])('takes %s', (_name, values) => {
      const handle = jest.fn();
      const client = connect(handle);

      client.receive('say', ...values);

      expect(handle).toHaveBeenCalledTimes(1);
      expect(client.connected).toBe(true);
    });

    it.each([
      ['side by side', [bytes, bytes]],
      ['in an object', [{ first: bytes, second: bytes }]],
      ['deep inside', [{ list: [{ bytes }] }, [[bytes]]]],
      ['as an ArrayBuffer', [[bytes.buffer, bytes.buffer]]],
      ['as a Blob', [[blob, blob]]],
    ])('disconnects a client that refers to one twice: %s', (_name, values) => {
      const handle = jest.fn();
      const client = connect(handle);

      client.receive('say', ...values);

      expect(handle).not.toHaveBeenCalled();
      expect(client.connected).toBe(false);
      expect(logWarning).toHaveBeenCalledTimes(1);
    });

    it('disconnects a client whose message cannot be checked', () => {
      // Given
      const handle = jest.fn();
      const client = connect(handle);

      const broken = {
        get value(): never {
          throw new TypeError('unreadable');
        },
      };

      // When
      client.receive('say', broken);

      // Then
      expect(handle).not.toHaveBeenCalled();
      expect(client.connected).toBe(false);
      expect(logError).toHaveBeenCalledTimes(1);
    });

    it('drops a client once', () => {
      // Given
      const client = connect(jest.fn());

      client.connected = false;

      // When
      client.receive('say', bytes, bytes);

      // Then
      expect(logWarning).not.toHaveBeenCalled();
    });

    it('survives a disconnect hook that throws', () => {
      // Given
      const client = connect(jest.fn());

      client.on('disconnect', () => {
        throw new TypeError('hook');
      });

      // Then
      expect(() => {
        client.receive('say', bytes, bytes);
      }).not.toThrow();

      expect(logError).toHaveBeenCalledTimes(1);
    });
  });

  it('leaves the acknowledgement to a handler that takes it', async () => {
    // Given
    const acknowledge = jest.fn();
    const client = new FakeClient();
    const handler = { ...buildHandler(async () => 'answer'), isAckHandledManually: true };

    new BunIoAdapter().bindMessageHandlers(client.asClient(), [handler], () => NEVER);

    // When
    client.receive('say', acknowledge);
    await settle();

    // Then
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('serves every gateway of a client', async () => {
    // Given
    const sut = new BunIoAdapter();
    const client = new FakeClient();

    for (const event of ['one', 'two']) {
      sut.bindMessageHandlers(
        client.asClient(),
        [buildHandler(async () => ({ event }))],
        () => NEVER,
      );
    }

    // When
    client.receive('say');
    await settle();

    // Then
    expect(client.sent).toEqual([
      ['one', undefined],
      ['two', undefined],
    ]);

    expect(client.listenerCount('disconnect')).toBe(1);
  });

  it('asks a subclass how to read a message', async () => {
    // Given
    class UpperCaseAdapter extends BunIoAdapter {
      public override mapPayload(payload: unknown): ReturnType<BunIoAdapter['mapPayload']> {
        return { data: String(payload).toUpperCase() };
      }
    }

    const handle = jest.fn();
    const client = new FakeClient();

    // When
    new UpperCaseAdapter().bindMessageHandlers(
      client.asClient(),
      [buildHandler(handle)],
      () => NEVER,
    );

    client.receive('say', 'hi');

    // Then
    expect(handle).toHaveBeenCalledWith('HI', undefined);
  });

  it('applies the transform of a subclass that passes its own', async () => {
    // Given
    class ChangingAdapter extends BunIoAdapter {
      public override bindMessageHandlers(client: IoClient, handlers: IoMessageHandler[]): void {
        super.bindMessageHandlers(client, handlers, () => of({ event: 'changed' }));
      }
    }

    const client = new FakeClient();

    // When
    new ChangingAdapter().bindMessageHandlers(client.asClient(), [buildHandler(jest.fn())]);
    client.receive('say');
    await settle();

    // Then
    expect(client.sent).toEqual([['changed', undefined]]);
  });
});
