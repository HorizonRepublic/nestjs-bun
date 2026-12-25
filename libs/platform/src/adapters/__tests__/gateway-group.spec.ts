import { EventEmitter } from 'node:events';

import type { GatewayHandler } from '../../types/http-server.ts';
import { GatewayGroup } from '../gateway-group.ts';

const buildHandler = (
  name: string,
  websocket: GatewayHandler['websocket'],
  rest: Partial<GatewayHandler> = {},
): GatewayHandler => ({
  websocket,
  owns: (data) => data === name,
  serves: (path) => path === `/${name}`,
  handle: () => Promise.resolve(new Response(name)),
  ...rest,
});

describe('GatewayGroup', () => {
  it('takes the largest message of any handler, and buffers no more than the strictest', () => {
    // Given
    const sut = new GatewayGroup([
      buildHandler('one', { maxPayloadLength: 10, backpressureLimit: 7, idleTimeout: 120 }),
      buildHandler('two', { maxPayloadLength: 5, backpressureLimit: 9, perMessageDeflate: true }),
    ]);

    // When / Then
    expect(sut.websocket).toMatchObject({
      maxPayloadLength: 10,
      backpressureLimit: 7,
      closeOnBackpressureLimit: true,
      idleTimeout: 0,
      perMessageDeflate: true,
    });
  });

  it.each<[string, GatewayHandler['websocket'][], number, boolean]>([
    ['when all have one', [{ idleTimeout: 60 }, { idleTimeout: 120 }], 120, true],
    ['next to Socket.IO', [{ idleTimeout: 60 }, { idleTimeout: 0, sendPings: false }], 60, true],
    ['unless one wants none', [{ idleTimeout: 60 }, { idleTimeout: 0 }], 0, true],
    ['but not for Socket.IO alone', [{ idleTimeout: 0, sendPings: false }], 0, false],
  ])('keeps an idle limit %s', (_case, settings, idleTimeout, sendPings) => {
    // Given
    const sut = new GatewayGroup(settings.map((one) => buildHandler('one', one)));

    // When / Then
    expect(sut.websocket).toMatchObject({ idleTimeout, sendPings });
  });

  it('asks the one that takes every path last', async () => {
    // Given
    const greedy = buildHandler('all', {}, { serves: () => true, listenForUpgrades: jest.fn() });
    const sut = new GatewayGroup([greedy, buildHandler('chat', {})]);

    // When
    // @ts-expect-error -- these handlers read neither the request nor the server
    const response = await sut.handle(null, new Request('http://h/chat'), null, '/chat');

    // Then
    expect(await response?.text()).toBe('chat');
    expect(sut.owns('chat')).toBe(true);
    expect(sut.owns('none')).toBe(false);
  });

  it('brings each event of a socket to the handler that owns it', () => {
    // Given
    const events = ['open', 'message', 'drain', 'close', 'ping', 'pong'] as const;
    const calls: string[] = [];

    const buildSettings = (name: string): GatewayHandler['websocket'] =>
      Object.fromEntries(
        events.map((event) => [event, (): number => calls.push(`${name} ${event}`)]),
      );

    const { websocket } = new GatewayGroup([
      buildHandler('one', buildSettings('one')),
      buildHandler('two', buildSettings('two')),
    ]);

    // When
    for (const event of events) {
      // @ts-expect-error -- the group reads only the data of a socket
      void websocket[event]?.({ data: 'two' }, 'x', 'y');
    }

    // Then
    expect(calls).toEqual(events.map((event) => `two ${event}`));
  });

  it('logs an error once, through the first handler', () => {
    // Given
    const [first, second] = [jest.fn(), jest.fn()];

    const { websocket } = new GatewayGroup([
      buildHandler('one', { error: first }),
      buildHandler('two', { error: second }),
    ]);

    // When
    // @ts-expect-error -- Bun gives the error alone
    void websocket.error?.(new TypeError('broken'));

    // Then
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('gives the server to the handler that listens for "upgrade"', () => {
    // Given
    const listen = jest.fn();
    const server = new EventEmitter();

    const sut = new GatewayGroup([
      buildHandler('one', {}),
      buildHandler('two', {}, { listenForUpgrades: listen }),
    ]);

    // When
    sut.listenForUpgrades(server);

    // Then
    expect(listen).toHaveBeenCalledWith(server);
  });
});
