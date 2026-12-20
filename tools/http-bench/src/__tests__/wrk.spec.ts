import { WrkFailedError } from '../errors/wrk-failed.error.ts';
import { parseWrkOutput, runWrk } from '../wrk.ts';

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

describe('parseWrkOutput', () => {
  it('reads throughput, requests, failed requests and latency percentiles in microseconds', () => {
    expect(parseWrkOutput(report)).toEqual({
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
    expect(parseWrkOutput(cleanReport).errorResponses).toBe(0);
  });

  it('gives NaN for numbers missing from a failed run', () => {
    // When
    const result = parseWrkOutput('unable to connect to 127.0.0.1:4000 Connection refused');

    // Then
    expect(result.requestsPerSecond).toBeNaN();
    expect(result.p99Us).toBeNaN();
  });
});

describe('runWrk', () => {
  it('fails instead of reporting numbers when wrk cannot load the URL', async () => {
    // Given: nothing listens on port 1
    const options = {
      url: 'http://127.0.0.1:1/',
      duration: '1s',
      threads: 1,
      connections: 1,
      script: undefined,
    };

    // When / Then
    await expect(runWrk(options)).rejects.toThrow(WrkFailedError);
  });
});
