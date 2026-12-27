import { InvalidIoOptionError } from '../../errors/invalid-io-option.error.ts';
import { MissingBunServerError } from '../../errors/missing-bun-server.error.ts';
import { UnsupportedGatewayOptionError } from '../../errors/unsupported-gateway-option.error.ts';
import { BunIoAdapter } from '../bun-io-adapter.ts';
import { EngineSettings } from '../utils/engine-settings.ts';

describe('BunIoAdapter', () => {
  it.each([
    ['perMessageDeflate', { zlibDeflateOptions: {} }],
    ['serveClient', true],
    ['initialPacket', 'hi'],
    ['allowEIO3', true],
    ['verifyClient', (): boolean => true],
  ])('refuses the option "%s", which would do nothing', (name, value) => {
    expect(() => new EngineSettings({ [name]: value })).toThrow(UnsupportedGatewayOptionError);
  });

  it.each([
    ['cookie', 'io'],
    ['cookie', { name: 1 }],
    ['perMessageDeflate', 'yes'],
    ['perMessageDeflate', { threshold: -1 }],
  ])('refuses %s: %p', (name, value) => {
    expect(() => new EngineSettings({ [name]: value })).toThrow(InvalidIoOptionError);
  });

  it.each(['cookie', 'perMessageDeflate', 'serveClient', 'allowEIO3'])(
    'takes "%s" that is turned off',
    (name) => {
      expect(() => new EngineSettings({ [name]: false })).not.toThrow();
    },
  );

  it.each([
    ['pingInterval', 0],
    ['pingTimeout', Number.NaN],
    ['upgradeTimeout', -1],
    ['maxHttpBufferSize', Infinity],
    ['transports', ['webtransport']],
    ['transports', []],
  ])('refuses %s %p', (name, value) => {
    expect(() => new EngineSettings({ [name]: value })).toThrow(InvalidIoOptionError);
  });

  it('refuses an origin no browser sends', () => {
    expect(() => new EngineSettings({ cors: { origin: ['https://app.test/'] } })).toThrow(
      'Invalid allowed origin',
    );
  });

  it.each([
    [{}, '/socket.io/'],
    [{ path: '/ws' }, '/ws/'],
    [{ path: 'ws/' }, '/ws/'],
    [{ path: '/ws', addTrailingSlash: false }, '/ws'],
    [{ path: '/', addTrailingSlash: false }, '/'],
  ])('with %p listens on %s', (options, path) => {
    expect(new EngineSettings(options).path).toBe(path);
  });

  it('checks its own options', () => {
    expect(() => new BunIoAdapter(undefined, { maxSendBufferSize: -1 })).toThrow(
      InvalidIoOptionError,
    );
  });

  it.each<[string, unknown]>([
    ['maxConcurrentMessages', 0],
    ['maxConcurrentMessages', -1],
    ['maxConcurrentMessages', 'x'],
    ['maxWaitingMessages', -1],
    ['maxWaitingMessages', 'x'],
  ])('refuses %s %p, which loses messages or is no number', (name, value) => {
    // Given
    const options: object = { [name]: value };

    // When / Then
    expect(() => new BunIoAdapter(undefined, options)).toThrow(InvalidIoOptionError);
  });

  it.each<object>([
    { maxConcurrentMessages: 1, maxWaitingMessages: 0 },
    { maxConcurrentMessages: Infinity, maxWaitingMessages: Infinity },
    { maxConcurrentMessages: undefined, maxWaitingMessages: undefined },

    // From an environment without the variable, and with it
    { maxConcurrentMessages: Number.NaN, maxWaitingMessages: null },
    { maxConcurrentMessages: '500', maxWaitingMessages: '0' },
  ])('takes the limits %p, as IoAdapter does', (options) => {
    expect(() => new BunIoAdapter(undefined, options)).not.toThrow();
  });

  it('needs an application on BunAdapter', () => {
    const server: object = { on: jest.fn() };

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a server of Node
    const sut = new BunIoAdapter(server as never);

    expect(() => sut.createIOServer(0)).toThrow(MissingBunServerError);
  });

  it('leaves the names of its fields to a subclass', async () => {
    // Given
    class OwnAdapter extends BunIoAdapter {
      private readonly options = 'mine';
      private readonly messages = 'mine';
      private readonly attachments = 'mine';

      public list(): string[] {
        return [this.options, this.messages, this.attachments];
      }
    }

    const server: object = { handleGateways: jest.fn() };

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the part of the server it needs
    const sut = new OwnAdapter(server as never);

    // When
    await sut.close(sut.createIOServer(0));

    // Then
    expect(sut.list()).toEqual(['mine', 'mine', 'mine']);
  });

  it('opens no port of its own without an application', () => {
    expect(() => new BunIoAdapter().createIOServer(0)).toThrow(MissingBunServerError);
  });

  it.each([
    ['allowedOrigins', '"cors" of the gateway'],
    ['cors', 'an option of the gateway'],
    ['maxSendBuffer', 'it takes'],
  ])('has no option "%s", and tells so at startup', (name, hint) => {
    // Given
    const options: object = { [name]: '*' };

    // When
    const create = (): unknown => new BunIoAdapter(undefined, { ...options });

    // Then
    expect(create).toThrow(`BunIoAdapter has no option "${name}"`);
    expect(create).toThrow(hint);
  });

  it('refuses a wrong trustProxy before a gateway needs it', () => {
    expect(() => new BunIoAdapter(undefined, { trustProxy: ['nowhere'] })).toThrow(
      'Option "trustProxy" of BunIoAdapter',
    );
  });

  it('gives a server nobody reaches in an application without HTTP', async () => {
    // Given
    const sut = new BunIoAdapter();
    const server = sut.createIOServer(undefined);

    // Then
    expect(() => server.emit('hello')).not.toThrow();
    await sut.close(server);
  });

  it('gives a slow client half a minute to catch up by default', () => {
    expect(Reflect.get(BunIoAdapter, 'defaultLimits')).toMatchObject({
      stalledBufferSize: 2 ** 23,
      stalledTimeout: 30_000,
    });
  });
});
