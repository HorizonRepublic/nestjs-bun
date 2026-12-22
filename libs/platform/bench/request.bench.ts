import { MicroBench } from '@repo/micro-bench';

import { BunHttpRequest } from '../src/adapters/bun-http-request.ts';
import { QueryString } from '../src/adapters/utils/query.ts';

// Each iteration gets a new Web request, because Bun caches its url and headers after the first read
const url = 'http://localhost:3000/users/42?q=abc&page=2';

const init = {
  headers: { accept: 'application/json', 'user-agent': 'bench', host: 'localhost:3000' },
};

const params = { id: '42' };
const parseQuery = (query: string): Record<string, unknown> => QueryString.parse(query);

const server = {
  requestIP: (): Bun.SocketAddress => ({ address: '127.0.0.1', family: 'IPv4', port: 5000 }),
  timeout: (): void => undefined,
  protocol: 'http' as const,
};

MicroBench.add('new Request (what Bun does before us)', () => {
  MicroBench.keep(new Request(url, init));
});

MicroBench.add('new Request + wrap', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, parseQuery));
});

MicroBench.add('new Request + wrap + url', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, parseQuery).url);
});

MicroBench.add('new Request + wrap + query (reads url first)', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, parseQuery).query);
});

MicroBench.add('new Request + wrap + headers', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, parseQuery).headers);
});

MicroBench.add('new Request + wrap + hostname', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, parseQuery).hostname);
});

await MicroBench.emit();
