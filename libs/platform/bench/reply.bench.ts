import { MicroBench } from '@repo/micro-bench';

import { BunHttpResponse } from '../src/adapters/bun-http-response.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

// Every row builds a new BunHttpResponse, as each request does; request.bench.ts measures the request
const request = TestingRequest.create();
const json = { id: '42', q: 'abc' };
const bytes = new Uint8Array(64);

MicroBench.add('new response + JSON', () => {
  const response = new BunHttpResponse(request);

  response.json(json);
  MicroBench.keep(response);
});

MicroBench.add('new response + content type + JSON', () => {
  const response = new BunHttpResponse(request);

  response.setHeader('content-type', 'application/problem+json');
  response.json(json);
  MicroBench.keep(response);
});

// What helmet sets, the same for every answer
const security: readonly (readonly [name: string, value: string])[] = [
  ['Content-Security-Policy', "default-src 'self'"],
  ['Cross-Origin-Opener-Policy', 'same-origin'],
  ['Cross-Origin-Resource-Policy', 'same-origin'],
  ['Origin-Agent-Cluster', '?1'],
  ['Referrer-Policy', 'no-referrer'],
  ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'],
  ['X-Content-Type-Options', 'nosniff'],
  ['X-Frame-Options', 'SAMEORIGIN'],
];

MicroBench.add('new response + security headers + JSON', () => {
  const response = new BunHttpResponse(request);

  for (const [name, value] of security) response.setHeader(name, value);

  response.json(json);
  MicroBench.keep(response);
});

let count = 0;

MicroBench.add('new response + security headers + one of its own + JSON', () => {
  const response = new BunHttpResponse(request);

  for (const [name, value] of security) response.setHeader(name, value);

  count += 1;
  response.setHeader('X-Request-Id', count);
  response.json(json);
  MicroBench.keep(response);
});

MicroBench.add('new response + text', () => {
  const response = new BunHttpResponse(request);

  response.send('ok');
  MicroBench.keep(response);
});

MicroBench.add('new response + bytes', () => {
  const response = new BunHttpResponse(request);

  response.send(bytes);
  MicroBench.keep(response);
});

MicroBench.add('new response + empty', () => {
  const response = new BunHttpResponse(request);

  response.end();
  MicroBench.keep(response);
});

MicroBench.add('new response + JSON + getHeaders(), as loggers do', () => {
  const response = new BunHttpResponse(request);

  response.json(json);
  MicroBench.keep(response.getHeaders());
});

// A stream listens to its request, so each of these rows builds a request too
MicroBench.add('new request and response + two parts at once', async () => {
  const { res: response } = TestingRequest.create();
  const result = response.takeResult();

  response.setHeader('content-type', 'text/plain');
  response.write('first');
  response.end('last');
  MicroBench.keep(await (await result).text());
});

MicroBench.add('new request and response + stream of two parts', async () => {
  const { res: response } = TestingRequest.create();
  const result = response.takeResult();

  response.write('first');

  const answer = await result;

  response.end('last');
  MicroBench.keep(await answer.text());
});

MicroBench.add('new request and response + stream cut short', async () => {
  const { res: response } = TestingRequest.create();
  const result = response.takeResult();

  response.write('first');

  const { body } = await result;

  response.destroy();
  MicroBench.keep(body);
});

await MicroBench.emit();
