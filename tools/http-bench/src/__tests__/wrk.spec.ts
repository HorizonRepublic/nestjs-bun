import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { Wrk } from '../wrk.ts';

const report = `Running 8s test @ http://127.0.0.1:4000/json
  2 threads and 64 connections
  Thread Stats   Avg      Stdev     Max   +/- Stdev
    Latency   312.05us  120.33us   9.81ms   93.12%
  Latency Distribution
     50%  275.00us
     75%  320.00us
     90%  410.00us
     99%    1.07ms
  1576152 requests in 8.00s, 220.45MB read
  Socket errors: connect 0, read 2, write 0, timeout 1
  Non-2xx or 3xx responses: 12
Requests/sec: 197019.00
Transfer/sec:     27.55MB
`;

describe('Wrk.parse', () => {
  it('reads throughput, requests, failed requests and latency percentiles in microseconds', () => {
    expect(Wrk.parse(report)).toEqual({
      requestsPerSecond: 197019,
      requests: 1576152,
      errorResponses: 15,
      p50Us: 275,
      p99Us: 1070,
    });
  });

  it('counts no failed requests when wrk reports none', () => {
    // Given
    const cleanReport = report
      .replace('  Socket errors: connect 0, read 2, write 0, timeout 1\n', '')
      .replace('  Non-2xx or 3xx responses: 12\n', '');

    // When / Then
    expect(Wrk.parse(cleanReport).errorResponses).toBe(0);
  });

  it('gives NaN for numbers missing from a failed run', () => {
    // When
    const result = Wrk.parse('unable to connect to 127.0.0.1:4000 Connection refused');

    // Then
    expect(result.requestsPerSecond).toBeNaN();
    expect(result.p99Us).toBeNaN();
  });
});

describe('Wrk.run', () => {
  const systemPath = process.env['PATH'];
  let directory: string;

  // Stands in for wrk, which CI does not have, and fails as it does without a server
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'wrk-'));

    const stub = join(directory, 'wrk');

    await writeFile(stub, '#!/bin/sh\necho "unable to connect: Connection refused" >&2\nexit 1\n');
    await chmod(stub, 0o755);
    process.env['PATH'] = `${directory}${delimiter}${systemPath}`;
  });

  afterEach(async () => {
    process.env['PATH'] = systemPath;
    await rm(directory, { recursive: true });
  });

  it('fails with the reason of wrk when it cannot load the URL', async () => {
    // Given
    const options = {
      url: 'http://127.0.0.1:1/',
      duration: '1s',
      threads: 1,
      connections: 1,
      headers: {},
      script: undefined,
    };

    // When / Then
    await expect(Wrk.run(options)).rejects.toThrow(/Connection refused/);
  });

  it('sends the headers of the route', async () => {
    // Given: a stand-in that names what it was called with
    await writeFile(join(directory, 'wrk'), '#!/bin/sh\necho "$*" >&2\nexit 1\n');

    const options = {
      url: 'http://127.0.0.1:1/',
      duration: '1s',
      threads: 1,
      connections: 1,
      headers: { cookie: 'a=1; b=2' },
      script: undefined,
    };

    // When / Then
    await expect(Wrk.run(options)).rejects.toThrow(/-H cookie: a=1; b=2/);
  });
});
