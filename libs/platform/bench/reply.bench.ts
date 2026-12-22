import { MicroBench } from '@repo/micro-bench';

import { TestingRequest } from '../src/testing/testing-request.ts';

// Every row builds a new BunHttpResponse, as each request does
const json = { id: '42', q: 'abc' };
const bytes = new Uint8Array(64);

MicroBench.add('new response + JSON', () => {
  const response = TestingRequest.create().res;

  response.json(json);
  MicroBench.keep(response);
});

MicroBench.add('new response + content type + JSON', () => {
  const response = TestingRequest.create().res;

  response.setHeader('content-type', 'application/problem+json');
  response.json(json);
  MicroBench.keep(response);
});

MicroBench.add('new response + text', () => {
  const response = TestingRequest.create().res;

  response.send('ok');
  MicroBench.keep(response);
});

MicroBench.add('new response + bytes', () => {
  const response = TestingRequest.create().res;

  response.send(bytes);
  MicroBench.keep(response);
});

MicroBench.add('new response + empty', () => {
  const response = TestingRequest.create().res;

  response.end();
  MicroBench.keep(response);
});

await MicroBench.emit();
