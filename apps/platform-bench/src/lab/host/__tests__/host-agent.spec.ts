import type { Server } from 'bun';

import { AgentFailedError } from '../../errors/agent-failed.error.ts';
import { InvalidLabOptionError } from '../../errors/invalid-lab-option.error.ts';
import { FakeHost } from '../../testing/fake-host.ts';
import type { StartRequest } from '../../types/host.ts';
import { HostAgent } from '../host-agent.ts';
import { RemoteHost } from '../remote-host.ts';

const token = 'a token of the tests';

const order: StartRequest = {
  target: 'express',
  app: 'core',
  probePath: '/',
  limits: { cores: null, nice: null, memoryMb: null },
};

describe('RemoteHost with a HostAgent', () => {
  const host = new FakeHost();
  let server: Server<undefined>;

  beforeAll(() => {
    server = new HostAgent(host).listen({ hostname: '127.0.0.1', port: 0, token });
  });

  afterAll(async () => {
    await server.stop(true);
  });

  it('passes orders and answers on', async () => {
    // Given
    const sut = new RemoteHost(server.url.href, token);

    // When
    await sut.prepare();

    const started = await sut.start(order);

    // Then
    expect(started).toEqual(await host.start(order));
    expect(await sut.sample()).toEqual(await host.sample());
    expect(await sut.describe()).toEqual(await host.describe());
    expect(await sut.readFreeMemoryMb()).toBeNull();

    await sut.stop();
    expect(host.isRunning).toBe(false);
  });

  it('shows the agent that it is alive while a load has no orders', async () => {
    // Given
    const sut = new RemoteHost(server.url.href, token, 5);
    const before = host.memoryQuestions;

    await sut.start(order);

    // When
    // oxlint-disable-next-line no-await-in-loop -- until the timer has asked twice
    while (host.memoryQuestions < before + 2) await Bun.sleep(1);

    // Then
    await sut.stop();
    expect(host.isRunning).toBe(false);
  });

  it('tells why an order failed', async () => {
    // Given
    const sut = new RemoteHost(server.url.href, token);

    // When / Then
    await expect(sut.start({ ...order, target: 'rm -rf' })).rejects.toThrow(/Unknown target/);
  });

  it('does not show itself alive after a start that failed', async () => {
    // Given
    const sut = new RemoteHost(server.url.href, token, 5);

    await expect(sut.start({ ...order, target: 'unknown' })).rejects.toThrow(AgentFailedError);

    // When
    const before = host.memoryQuestions;

    await Bun.sleep(50);

    // Then
    expect(host.memoryQuestions).toBe(before);
  });

  it('needs no token on the own machine', async () => {
    // Given
    const agent = new HostAgent(host).listen({ hostname: '127.0.0.1', port: 0, token: '' });

    // When / Then
    expect(await new RemoteHost(agent.url.href, '').sample()).toEqual(await host.sample());

    await agent.stop(true);
  });

  it('refuses a wrong token', async () => {
    await expect(new RemoteHost(server.url.href, 'wrong').sample()).rejects.toThrow(
      AgentFailedError,
    );
  });

  it('does not open to a network with a short token', () => {
    expect(() => {
      HostAgent.checkToken({ hostname: '0.0.0.0', port: 0, token: 'short' });
    }).toThrow(InvalidLabOptionError);
  });
});
