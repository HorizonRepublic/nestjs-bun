import { MicroBench } from '@repo/micro-bench';

import { BodyParsers } from '../src/body-parser/body-parsers.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

// A new request per iteration, because Bun builds its Headers object on the first read
const url = 'http://localhost:3000/users/42';
const headers = { accept: 'application/json', 'user-agent': 'bench', host: 'localhost:3000' };
const text = '{"name":"bench","tags":["a","b","c"],"n":42,"nested":{"ok":true}}';

const jsonHeaders = {
  ...headers,
  'content-type': 'application/json',
  'content-length': String(text.length),
};

const parsers = new BodyParsers();

parsers.add('json', {}, false);
parsers.add('urlencoded', {}, false);

// One wrapper for all, so that a row counts only the parser
const wrapper = TestingRequest.create();
const fields: { webRequest: Request; method: string } = wrapper;

const parse = (webRequest: Request): Promise<unknown> | null => {
  fields.webRequest = webRequest;
  fields.method = webRequest.method;

  return parsers.read(wrapper);
};

const form = 'name=bench&email=bench%40example.com&message=two+words&n=42';

const formHeaders = {
  ...headers,
  'content-type': 'application/x-www-form-urlencoded',
  'content-length': String(form.length),
};

const buildForm = (): Request =>
  new Request(url, { method: 'POST', headers: formHeaders, body: form });

const buildPost = (): Request =>
  new Request(url, { method: 'POST', headers: jsonHeaders, body: text });

MicroBench.add('new Request (GET)', () => {
  MicroBench.keep(new Request(url, { headers }));
});

MicroBench.add('new Request (GET) + JsonBodyParser', () => {
  MicroBench.keep(parse(new Request(url, { headers })));
});

MicroBench.add('new Request (POST)', () => {
  MicroBench.keep(buildPost());
});

MicroBench.add('new Request (POST) + request.json()', () => buildPost().json());

MicroBench.add('new Request (POST) + JsonBodyParser', () => parse(buildPost()));

MicroBench.add('new Request (POST form) + request.formData()', () => buildForm().formData());

MicroBench.add('new Request (POST form) + UrlencodedBodyParser', () => parse(buildForm()));

await MicroBench.emit();
