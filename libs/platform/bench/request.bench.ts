import { MicroBench } from '@repo/micro-bench';

import { BunHttpRequest } from '../src/adapters/bun-http-request.ts';
import { ProxyTrust } from '../src/adapters/proxy-trust.ts';
import { QueryString } from '../src/adapters/utils/query.ts';
import { TimeLimits } from '../src/adapters/utils/time-limits.ts';

// Each iteration gets a new Web request, because Bun caches its url and headers after the first read
const url = 'http://localhost:3000/users/42?q=abc&page=2';

const init = {
  headers: { accept: 'application/json', 'user-agent': 'bench', host: 'localhost:3000' },
};

const params = { id: '42' };

const settings = {
  parseQuery: (query: string): Record<string, unknown> => QueryString.parse(query),
  limits: new TimeLimits(),
  proxies: ProxyTrust.fromOption(),
  getServer: (): null => null,
  reportError: (): void => {},
};

const behindProxy = { ...settings, proxies: ProxyTrust.fromOption('loopback, uniquelocal') };

const forwardedInit = {
  headers: { ...init.headers, 'x-forwarded-for': '203.0.113.7, 10.0.0.4' },
};

const server = {
  requestIP: (): Bun.SocketAddress => ({ address: '127.0.0.1', family: 'IPv4', port: 5000 }),
  timeout: (): void => undefined,
  protocol: 'http' as const,
};

MicroBench.add('new Request (what Bun does before us)', () => {
  MicroBench.keep(new Request(url, init));
});

MicroBench.add('new Request + wrap', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, settings));
});

MicroBench.add('new Request + wrap + url', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, settings).url);
});

MicroBench.add('new Request + wrap + query (reads url first)', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, settings).query);
});

MicroBench.add('new Request + wrap + headers', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, settings).headers);
});

MicroBench.add('new Request + wrap + hostname', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, settings).hostname);
});

// Without what Bun takes to look the address up, as the server here is not a real one
MicroBench.add('new Request + wrap + ip', () => {
  MicroBench.keep(new BunHttpRequest(new Request(url, init), params, server, settings).ip);
});

MicroBench.add('new Request + wrap + ip behind two trusted proxies', () => {
  const request = new Request(url, forwardedInit);

  MicroBench.keep(new BunHttpRequest(request, params, server, behindProxy).ip);
});

await MicroBench.emit();
