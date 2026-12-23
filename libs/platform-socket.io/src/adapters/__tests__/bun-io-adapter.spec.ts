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

  it('needs an application on BunAdapter', () => {
    const server: object = { on: jest.fn() };

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a server of Node
    const sut = new BunIoAdapter(server as never);

    expect(() => sut.createIOServer(0)).toThrow(MissingBunServerError);
  });

  it('gives a server nobody reaches in an application without HTTP', async () => {
    // Given
    const sut = new BunIoAdapter();
    const server = sut.createIOServer(undefined);

    // Then
    expect(() => server.emit('hello')).not.toThrow();
    await sut.close(server);
  });
});
