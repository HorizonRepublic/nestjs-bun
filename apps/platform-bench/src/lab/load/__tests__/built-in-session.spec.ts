import type { ClientJob, HttpJob, WorkerCounts } from '../../types/load.ts';
import { BuiltInSession } from '../built-in-session.ts';

const http: HttpJob = {
  kind: 'http',
  host: '127.0.0.1',
  port: 1,
  request: new Uint8Array(),
  expectedStatus: 200,
  expectedBody: new Uint8Array(),
  connections: 5,
  pipelining: 1,
  rate: 100,
};

const clients: ClientJob = {
  kind: 'clients',
  host: '127.0.0.1',
  port: 1,
  protocol: 'websocket',
  action: 'echo',
  clients: 3,
  maxConnections: 10,
};

describe('BuiltInSession.split', () => {
  it('shares connections and the rate', () => {
    expect(BuiltInSession.split(http, 2)).toEqual([
      { ...http, connections: 3, rate: 50 },
      { ...http, connections: 2, rate: 50 },
    ]);
  });

  it('gives no worker nothing to do', () => {
    expect(BuiltInSession.split({ ...clients, clients: 1 }, 4)).toHaveLength(1);
  });

  it('leaves a broadcast to one worker, which has to see every client', () => {
    // Given
    const job: ClientJob = { ...clients, action: 'broadcast' };

    // When / Then
    expect(BuiltInSession.split(job, 4)).toEqual([job]);
  });
});

describe('BuiltInSession.merge', () => {
  it('adds what workers did at the same time', () => {
    // Given
    const part: WorkerCounts = {
      operations: 10,
      seconds: 2,
      errors: 1,
      problems: ['same'],
      histogram: [[100, 10]],
      cpuSeconds: 0.5,
    };

    // When / Then
    expect(BuiltInSession.merge([part, { ...part, histogram: [[300, 30]] }])).toEqual({
      operations: 20,
      seconds: 2,
      errors: 2,
      problems: ['same'],
      latency: { p50: 300, p90: 300, p99: 300, p999: 300 },
      cpuSeconds: 1,
      threads: 2,
      receivedBytes: null,
    });
  });
});
