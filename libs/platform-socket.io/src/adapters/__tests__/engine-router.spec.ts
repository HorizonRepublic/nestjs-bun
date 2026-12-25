import { EngineRouter } from '../engine-router.ts';
import { SocketEngine } from '../socket-engine.ts';
import { EngineSettings } from '../utils/engine-settings.ts';

describe('EngineRouter.owns', () => {
  it.each([
    ['a socket of an engine', { engine: new SocketEngine(new EngineSettings()) }, true],
    ['a socket of another handler', { server: {} }, false],
    ['a socket with another engine', { engine: {} }, false],
    ['no data', undefined, false],
  ])('tells %s', (_what, data, expected) => {
    expect(
      new EngineRouter({ maxSendBufferSize: 1, stalledBufferSize: 1, stalledTimeout: 0 }).owns(
        data,
      ),
    ).toBe(expected);
  });
});
