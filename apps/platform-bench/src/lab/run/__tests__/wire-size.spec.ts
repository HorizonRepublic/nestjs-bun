import type { HttpJob, LoadOutcome } from '../../types/load.ts';
import { WireSize } from '../wire-size.ts';

const job: HttpJob = {
  kind: 'http',
  host: '127.0.0.1',
  port: 1,
  request: new Uint8Array(),
  expectedStatus: 200,
  expectedBody: new Uint8Array(),
  connections: 10,
  pipelining: 1,
  rate: null,
};

const compare = (receivedBytes: number | null): string[] => {
  const outcome: LoadOutcome = {
    operations: 1000,
    seconds: 1,
    errors: 0,
    problems: [],
    latency: { p50: 1, p90: 1, p99: 1, p999: 1 },
    cpuSeconds: 1,
    threads: 1,
    receivedBytes,
  };

  return WireSize.compare(outcome, 200, job);
};

describe('WireSize.compare', () => {
  it.each([
    ['exactly right', 200_000],
    ['with answers that were on their way', 201_900],
    ['from a generator that compares bodies itself', null],
  ])('accepts bytes %s', (_name, bytes) => {
    expect(compare(bytes)).toEqual([]);
  });

  it.each([100_000, 300_000])('refuses %d bytes', (bytes) => {
    expect(compare(bytes)).toEqual([expect.stringContaining('not all were right')]);
  });
});
