import { MicroBench } from '@repo/micro-bench';

import { BunHttpRequest } from '../src/adapters/bun-http-request.ts';

// One Web request reused; each benchmark wraps it in a new BunHttpRequest, as a request does
const webRequest = new Request('http://localhost:3000/users/42?q=abc&page=2', {
  headers: { accept: 'application/json', 'user-agent': 'bench', host: 'localhost:3000' },
});

const params = { id: '42' };

const server = {
  requestIP: (): Bun.SocketAddress => ({ address: '127.0.0.1', family: 'IPv4', port: 5000 }),
};

MicroBench.add('request: construct', () => {
  MicroBench.keep(new BunHttpRequest(webRequest, params, server));
});

MicroBench.add('request: url', () => {
  MicroBench.keep(new BunHttpRequest(webRequest, params, server).url);
});

MicroBench.add('request: query', () => {
  MicroBench.keep(new BunHttpRequest(webRequest, params, server).query);
});

MicroBench.add('request: headers', () => {
  MicroBench.keep(new BunHttpRequest(webRequest, params, server).headers);
});

MicroBench.add('request: hostname', () => {
  MicroBench.keep(new BunHttpRequest(webRequest, params, server).hostname);
});

await MicroBench.emit();
