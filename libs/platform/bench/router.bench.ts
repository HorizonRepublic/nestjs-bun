import { MicroBench } from '@repo/micro-bench';
import FindMyWay from 'find-my-way';

import { RoutePath } from '../src/router/route-path.ts';
import { RouteTable } from '../src/router/route-table.ts';

// A small API plus a generated large one
const table = new RouteTable();
const handler = (): undefined => undefined;

const routes = [
  '/health',
  '/users',
  '/users/:id',
  '/users/:id/posts',
  '/users/:id/posts/:postId',
  '/users/:id/posts/:postId/comments/:commentId',
  '/files/{*path}',
  '/reports/:name.:ext',
  '/api/v1/admin/settings/:key',
  ...Array.from({ length: 200 }, (_, index) => `/resource${index}/:id/items/:item`),
];

for (const path of routes) table.add(['GET'], RoutePath.expand(path), handler);

// The router platform-node matches with, set up as it does, for side by side rows
const findMyWay = FindMyWay({
  ignoreTrailingSlash: true,
  maxParamLength: RouteTable.defaultMaxParamLength,
});

// find-my-way writes a wildcard as "*"
const nestWildcard = '{*path}';
const findMyWayWildcard = '*';

for (const path of routes) {
  findMyWay.on('GET', path.replace(nestWildcard, findMyWayWildcard), handler);
}

// A fresh substring per call, as a server gets; a template literal would add a rope
const ids = ['42', '7', '1001', 'abc', 'x9', '512', 'id-1', 'zz'];
const mask = ids.length - 1;
let round = 0;

const buildInputs = (build: (id: string, index: number) => string): (() => string) => {
  const inputs = ids.map((id, index) => `#${build(id, index)}`);

  return () => {
    round = (round + 1) & mask;

    return (inputs[round] ?? '#/').slice(1);
  };
};

const staticPath = buildInputs(() => '/users');
const oneParam = buildInputs((id) => `/users/${id}`);
const threeParams = buildInputs((id, index) => `/users/${id}/posts/${index}/comments/${id}`);
const wildcard = buildInputs((id) => `/files/${id}/b/c`);
const inSegment = buildInputs((id) => `/reports/${id}.json`);
const large = buildInputs((id, index) => `/resource150/${id}/items/${index}`);
const staticChain = buildInputs((id) => `/api/v1/admin/settings/${id}`);
const miss = buildInputs((id) => `/nowhere/${id}`);
const trailingSlash = buildInputs((id) => `/users/${id}/`);

MicroBench.add('input only (slice)', () => {
  MicroBench.keep(oneParam());
});

MicroBench.add('static /users', () => {
  MicroBench.keep(table.lookup('GET', staticPath()));
});

MicroBench.add('find-my-way: static /users', () => {
  MicroBench.keep(findMyWay.find('GET', staticPath()));
});

MicroBench.add('one param /users/:id', () => {
  MicroBench.keep(table.lookup('GET', oneParam()));
});

MicroBench.add('find-my-way: one param /users/:id', () => {
  MicroBench.keep(findMyWay.find('GET', oneParam()));
});

MicroBench.add('three params', () => {
  MicroBench.keep(table.lookup('GET', threeParams()));
});

MicroBench.add('find-my-way: three params', () => {
  MicroBench.keep(findMyWay.find('GET', threeParams()));
});

MicroBench.add('wildcard /files/{*path}', () => {
  MicroBench.keep(table.lookup('GET', wildcard()));
});

MicroBench.add('find-my-way: wildcard /files/{*path}', () => {
  MicroBench.keep(findMyWay.find('GET', wildcard()));
});

MicroBench.add('in-segment /reports/:name.:ext', () => {
  MicroBench.keep(table.lookup('GET', inSegment()));
});

MicroBench.add('find-my-way: in-segment /reports/:name.:ext', () => {
  MicroBench.keep(findMyWay.find('GET', inSegment()));
});

MicroBench.add('large table /resource150/:id/items/:item', () => {
  MicroBench.keep(table.lookup('GET', large()));
});

MicroBench.add('find-my-way: large table /resource150/:id/items/:item', () => {
  MicroBench.keep(findMyWay.find('GET', large()));
});

MicroBench.add('static chain /api/v1/admin/settings/:key', () => {
  MicroBench.keep(table.lookup('GET', staticChain()));
});

MicroBench.add('find-my-way: static chain /api/v1/admin/settings/:key', () => {
  MicroBench.keep(findMyWay.find('GET', staticChain()));
});

MicroBench.add('miss (404)', () => {
  MicroBench.keep(table.lookup('GET', miss()));
});

MicroBench.add('find-my-way: miss (404)', () => {
  MicroBench.keep(findMyWay.find('GET', miss()));
});

MicroBench.add('trailing slash /users/:id/', () => {
  MicroBench.keep(table.lookup('GET', trailingSlash()));
});

MicroBench.add('find-my-way: trailing slash /users/:id/', () => {
  MicroBench.keep(findMyWay.find('GET', trailingSlash()));
});

await MicroBench.emit();
