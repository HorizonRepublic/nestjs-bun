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

// A stream listens to its request, so each of these rows builds a request too
MicroBench.add('new request and response + stream of two parts', async () => {
  const { res: response } = TestingRequest.create();
  const result = response.takeResult();

  response.write('first');
  response.end('last');
  MicroBench.keep(await (await result).text());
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
