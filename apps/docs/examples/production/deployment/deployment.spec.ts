import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';

import { ExampleProcess } from '../../support/example-process.ts';
import { RunningExample } from '../../support/running-example.ts';

const folder = new URL('./', import.meta.url).pathname;

const readHealthCheck = async (port: number): Promise<string[]> => {
  const line = await Bun.file(`${folder}healthcheck.Dockerfile`).text();
  const command: string[] = JSON.parse(
    line.slice(line.indexOf('[')).replace('\\\n', ''),
  );

  return command.map((part) => part.replace('3000', String(port)));
};

/** Lets an example listen where a spec may; gives what the example has asked for. */
const serveElsewhere = (place: object): object[] => {
  const { serve } = Bun;
  const asked: object[] = [];

  jest.spyOn(Bun, 'serve').mockImplementation((options: object) => {
    asked.push(options);

    return serve(Object({ ...options, ...place }));
  });

  return asked;
};

describe('Production / Deployment', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('starts, and passes the health check of the image', async () => {
    await using app = await RunningExample.start('production/deployment/main.ts');

    const cat = await app.fetch('/cats/Tom');
    const check = Bun.spawn(await readHealthCheck(app.port));

    expect(await cat.json()).toEqual({ name: 'Tom', breed: 'Maine Coon' });
    expect(await check.exited).toBe(0);
  });

  it('fails the health check when nobody answers', async () => {
    const free = Bun.serve({ port: 0, fetch: () => new Response() });
    const command = await readHealthCheck(free.port ?? 0);

    await free.stop(true);

    expect(await Bun.spawn(command, { stderr: 'ignore' }).exited).toBe(1);
  });

  it('ends with 0 when the container is stopped', async () => {
    await using app = await ExampleProcess.start('production/deployment/main.ts');

    expect(await app.stop()).toBe(0);
  });

  it('stops its processes with it, and ends with their worst code', async () => {
    const place = await mkdtemp(join(tmpdir(), 'cluster-'));
    const parent = join(place, 'cluster.ts');
    const worker = join(place, 'src', 'main.ts');

    await Bun.write(parent, Bun.file(`${folder}cluster.ts`));
    await Bun.write(
      worker,
      `process.on('SIGTERM', () => setTimeout(() => process.exit(0), 50));
      setInterval(() => undefined, 1000);
      console.log('ready ' + process.pid);`,
    );

    const run = async (
      act: (cluster: Bun.Subprocess, pids: number[]) => void,
    ): Promise<number> => {
      await using cluster = Bun.spawn(['bun', parent], {
        cwd: place,
        stdout: 'pipe',
      });

      let output = '';

      for await (const part of cluster.stdout) {
        output += new TextDecoder().decode(part);
        const pids = output.match(/\d+(?=\n)/g) ?? [];

        if (pids.length === navigator.hardwareConcurrency) {
          act(cluster, pids.map(Number));

          break;
        }
      }

      return cluster.exited;
    };

    expect(
      await run((cluster) => {
        cluster.kill();
      }),
    ).toBe(0);
    expect(
      await run((_cluster, [pid = 0]) => {
        process.kill(pid, 'SIGKILL');
      }),
    ).toBe(137);

    await rm(place, { recursive: true });
  });

  it('needs the options of tsconfig.json where it starts', async () => {
    const app = Bun.spawn([Bun.argv[0] ?? 'bun', `${folder}main.ts`], {
      cwd: tmpdir(),
      stdout: 'ignore',
      stderr: 'pipe',
      env: { ...Bun.env, NO_COLOR: '1' },
    });

    expect(await app.stderr.text()).toContain(
      "TypeError: undefined is not an object (evaluating 'descriptor.value')",
    );
  });

  it('takes the address from the proxy on a Unix socket', async () => {
    const unix = join(tmpdir(), `cats-${process.pid}.sock`);
    const asked = serveElsewhere({ unix });

    await import('./socket.ts');

    const response = await fetch('http://cats.example.com/whoami', {
      unix,
      headers: { 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https' },
    });

    expect(asked).toMatchObject([{ unix: '/run/cats/app.sock' }]);

    expect(await response.json()).toEqual({
      ip: '203.0.113.7',
      protocol: 'https',
      hostname: 'cats.example.com',
    });
  });

  it('shares a port with other processes', async () => {
    const other = Bun.serve({
      port: 0,
      reusePort: true,
      fetch: () => new Response('other'),
    });
    const { port } = other;
    const asked = serveElsewhere({ port });

    await import('./several-processes.ts');
    await other.stop(true);

    const response = await fetch(`http://127.0.0.1:${port}/health`);

    expect(asked).toMatchObject([
      { port: 3000, hostname: '0.0.0.0', reusePort: true },
    ]);
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});
