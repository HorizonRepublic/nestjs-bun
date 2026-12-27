import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import type { Server } from 'bun';

import { ChildProcesses } from '../../process/child-processes.ts';
import { GreetingServer } from '../../testing/greeting-server.ts';
import { HttpRequestWriter } from '../http-request-writer.ts';
import { WrkSession } from '../wrk-session.ts';

const { host, text } = GreetingServer;

describe('WrkSession.finish', () => {
  const children = new ChildProcesses();
  let server: Server<undefined>;

  afterEach(async () => {
    children.killAll();
    await server.stop(true);
  });

  it('finds requests that are never answered, of which wrk says nothing', async () => {
    // Given
    server = GreetingServer.start((count) =>
      count % 100 === 0 ? Promise.withResolvers<Response>().promise : new Response(text),
    );

    const request = { method: 'GET', path: '/', headers: {} } as const;
    const port = server.port ?? 0;

    const sut = new WrkSession(
      request,
      {
        kind: 'http',
        host,
        port,
        request: HttpRequestWriter.write(request, host, port),
        expectedStatus: 200,
        expectedBody: Buffer.from(text),
        connections: 2,
        pipelining: 1,
        rate: null,
      },
      { children, limits: { cores: null, nice: null, memoryMb: null }, threads: 1 },
    );

    // When / Then
    expect(await sut.finish()).toEqual(['2 requests got no answer']);
  }, 20_000);
});

describe('WrkSession.run', () => {
  const children = new ChildProcesses();
  const systemPath = process.env['PATH'];
  let folder: string;

  const summary = {
    requests: 1000,
    bytes: 5000,
    microseconds: 2_000_000,
    socketErrors: 0,
    statusErrors: 400,
    p50: 1,
    p90: 2,
    p99: 3,
    p999: 4,
  };

  // Stands in for wrk, which CI does not have
  const installWrk = async (script: string): Promise<void> => {
    const stub = join(folder, 'wrk');

    await Bun.write(stub, `#!/bin/sh\necho "$*" > "${folder}/arguments"\n${script}\n`);
    await chmod(stub, 0o755);
  };

  const build = (expectedStatus: number, connections = 100): WrkSession =>
    new WrkSession(
      { method: 'GET', path: '/json', headers: {} },
      {
        kind: 'http',
        host,
        port: 1,
        request: Buffer.from(''),
        expectedStatus,
        expectedBody: Buffer.from(text),
        connections,
        pipelining: 1,
        rate: null,
      },
      { children, limits: { cores: null, nice: null, memoryMb: null }, threads: 8 },
    );

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'bench-wrk-stub-'));
    process.env['PATH'] = `${folder}${delimiter}${systemPath}`;
  });

  afterEach(async () => {
    process.env['PATH'] = systemPath;
    await rm(folder, { recursive: true });
  });

  it('asks for threads that share the connections without a rest', async () => {
    // Given
    await installWrk(`echo 'BENCH_SUMMARY ${JSON.stringify(summary)}'`);

    // When
    await build(200).run(2000);

    // Then
    expect(await Bun.file(join(folder, 'arguments')).text()).toContain('-t5 -c100 -d2s');
  });

  it.each([
    [200, 600, 400],
    [404, 400, 600],
  ])('with an expected %i counts %i right answers', async (status, operations, errors) => {
    // Given
    await installWrk(`echo 'BENCH_SUMMARY ${JSON.stringify(summary)}'`);

    // When / Then
    expect(await build(status).run(1000)).toMatchObject({
      operations,
      errors,
      problems: [`${errors} answers had a wrong status`],
      seconds: 2,
    });
  });

  it('fails with the words of wrk when there is no report', async () => {
    // Given
    await installWrk('echo "unable to connect" >&2; exit 1');

    // When / Then
    await expect(build(200).run(1000)).rejects.toThrow('unable to connect');
  });
});
