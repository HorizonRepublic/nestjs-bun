import { EventEmitter } from 'node:events';

import type { WsMessageHandler } from '@nestjs/common';

import { EMPTY, from, lastValueFrom, map, of } from 'rxjs';
import type { Observable } from 'rxjs';

import { GatewayConflictError } from '../../errors/gateway-conflict.error.ts';
import { InvalidWsOptionError } from '../../errors/invalid-ws-option.error.ts';
import { MissingBunServerError } from '../../errors/missing-bun-server.error.ts';
import { UnsupportedGatewayOptionError } from '../../errors/unsupported-gateway-option.error.ts';
import { BunWsAdapter } from '../bun-ws-adapter.ts';
import type { BunWsClient } from '../bun-ws-client.ts';

describe('BunWsAdapter', () => {
  it.each([
    ['cors', '"allowedOrigins"'],
    ['allowedOrigins', 'the whole adapter'],
    ['namespace', '"path"'],
    ['allowRequest', '"verifyClient"'],
    ['perMessageDeflate', 'the whole adapter'],
    ['transports', 'remove it'],
  ])('refuses the gateway option "%s" and tells what to do', (name, hint) => {
    // Given
    const options: object = { [name]: true };

    // When
    const create = (): unknown => new BunWsAdapter().createWithoutListener({ ...options });

    // Then
    expect(create).toThrow(UnsupportedGatewayOptionError);
    expect(create).toThrow(hint);
  });

  it('takes an unknown option that is undefined, as a config may leave it', () => {
    // Given
    const options: object = { cors: undefined };

    // Then
    expect(() => new BunWsAdapter().createWithoutListener({ ...options })).not.toThrow();
  });

  it.each([
    [{ maxPayload: 0 }],
    [{ maxPayload: Number.NaN }],
    [{ maxConcurrentMessages: -1 }],
    [{ maxConcurrentMessages: 1.5 }],
    [{ maxSendBufferSize: '1' }],
    [{ idleTimeout: 960_001 }],
    [{ idleTimeout: -1 }],
    [{ idleTimeout: 30 }],
    [{ gracefulShutdown: true, gracePeriod: 0 }],
    [{ gracefulShutdown: 'false' }],
    [{ perMessageDeflate: {} }],
    [{ messageParser: 'json' }],
  ])('refuses %p at startup', (options: object) => {
    expect(() => new BunWsAdapter(undefined, { ...options })).toThrow(InvalidWsOptionError);
  });

  it.each([
    ['cors', '"allowedOrigins"'],
    ['allowedOrigin', 'it takes'],
    ['unclaimedUpgradeTimeout', 'remove it'],
  ])('has no option "%s", and tells so at startup', (name, hint) => {
    // Given
    const options: object = { [name]: '*' };

    // When
    const create = (): unknown => new BunWsAdapter(undefined, { ...options });

    // Then
    expect(create).toThrow(`BunWsAdapter has no option "${name}"`);
    expect(create).toThrow(hint);
  });

  it.each([
    [{ gracePeriod: 0 }],
    [{ gracefulShutdown: null }],
    [{ gracefulShutdown: true, gracePeriod: null }],
    [{ messageParser: null }],
  ])('takes %p, as WsAdapter does', (options: object) => {
    expect(() => new BunWsAdapter(undefined, { ...options })).not.toThrow();
  });

  it('refuses a wrong trustProxy before a gateway needs it', () => {
    expect(() => new BunWsAdapter(undefined, { trustProxy: ['nowhere'] })).toThrow(
      'Option "trustProxy" of BunWsAdapter',
    );
  });

  it('refuses a maxPayload of a gateway that is no number', () => {
    expect(() => new BunWsAdapter().createWithoutListener({ maxPayload: Number.NaN })).toThrow(
      InvalidWsOptionError,
    );
  });

  it('needs an application on BunAdapter for the shared port', () => {
    // Given
    const server: object = new EventEmitter();

    // Then
    expect(() => new BunWsAdapter(Object.assign(server)).create(0)).toThrow(MissingBunServerError);
  });

  it('takes a message parser later, as WsAdapter does', () => {
    // Given
    const sut = new BunWsAdapter();

    // Then
    expect(() => {
      sut.setMessageParser(() => null);
    }).not.toThrow();

    expect(() => {
      // @ts-expect-error -- from code without types
      sut.setMessageParser('json');
    }).toThrow(InvalidWsOptionError);
  });

  it('refuses a subclass whose check of messages would never run', () => {
    // Given
    class CheckingAdapter extends BunWsAdapter {
      public bindMessageHandler(): Observable<never> {
        return EMPTY;
      }
    }

    // One that calls it itself
    class CallingAdapter extends CheckingAdapter {
      public override bindMessageHandlers(): void {
        this.bindMessageHandler();
      }
    }

    // One that leaves the messages to BunWsAdapter after all
    class LoggingAdapter extends CheckingAdapter {
      public override bindMessageHandlers(client: BunWsClient): void {
        super.bindMessageHandlers(client, []);
      }
    }

    // Then
    expect(() => new CheckingAdapter().createWithoutListener()).toThrow('bindMessageHandler()');

    expect(() => {
      new LoggingAdapter().bindMessageHandlers(Object.assign(Object.create(null)));
    }).toThrow('bindMessageHandler()');

    expect(() => new CallingAdapter().createWithoutListener()).not.toThrow();
  });

  it('runs the transform of a subclass on what a handler gives', async () => {
    // Given
    class MarkingAdapter extends BunWsAdapter {
      public override bindMessageHandlers(
        client: BunWsClient,
        handlers: WsMessageHandler[],
        transform: (data: unknown) => Observable<unknown>,
      ): void {
        super.bindMessageHandlers(client, handlers, (data) =>
          transform(data).pipe(map((answer) => [answer, 'marked'])),
        );
      }
    }

    const bind = jest.fn(
      (_handlers: ReadonlyMap<string, WsMessageHandler['callback']>) => undefined,
    );

    const client: object = { queue: { bind } };

    // When
    new MarkingAdapter().bindMessageHandlers(
      Object.assign(client),
      [
        {
          message: 'a',
          isAckHandledManually: false,
          callback: (): Observable<string> => of('b'),
        },
      ],
      () => of('b'),
    );

    const answer = bind.mock.calls[0]?.[0].get('a')?.(null);

    // Then
    expect(await lastValueFrom(from(answer ?? []))).toEqual(['b', 'marked']);
  });

  it('refuses a second server on a path, which would take the clients of the first', () => {
    // Given
    const server: object = Object.assign(new EventEmitter(), { handleGateways: jest.fn() });
    const sut = new BunWsAdapter(Object.assign(server));
    const first = sut.create(0, { path: 'chat' });

    // Then
    expect(() => sut.create(0, { path: '/chat/' })).toThrow(GatewayConflictError);
    first.close();
    expect(() => sut.create(0, { path: '/chat' })).not.toThrow();
  });

  it('gives a gateway without HTTP a server that nobody hears', () => {
    // Given
    const sut = new BunWsAdapter().createWithoutListener();

    // Then
    expect(() => {
      sut.broadcast('hello');
      sut.publish('topic', { event: 'a', data: 1 });
    }).not.toThrow();

    expect(sut.clients.size).toBe(0);
  });
});
