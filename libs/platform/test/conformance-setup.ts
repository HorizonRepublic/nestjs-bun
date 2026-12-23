// oxlint-disable-next-line no-restricted-imports -- only bun:test replaces modules
import { mock } from 'bun:test';

import * as platformExpress from '@nestjs/platform-express';
import * as platformFastify from '@nestjs/platform-fastify';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '../src/index.ts';

const TargetAdapter = process.env['NEST_CONFORMANCE_ADAPTER'] === 'node' ? NodeAdapter : BunAdapter;

// What Nest builds for an application without an adapter, as most of the suite does
class DefaultAdapter extends TargetAdapter {
  public constructor() {
    super();
  }
}

// A case on Fastify would pass whatever BunAdapter does, so it must not count
// oxlint-disable-next-line prefer-arrow/prefer-arrow-functions -- it is called with new
const RefusedAdapter = function RefusedAdapter(): never {
  throw new TypeError('This case runs on Fastify, not on the target adapter');
};

void mock.module('@nestjs/platform-express', () => ({
  ...platformExpress,
  ExpressAdapter: DefaultAdapter,
}));

void mock.module('@nestjs/platform-fastify', () => ({
  ...platformFastify,
  FastifyAdapter: RefusedAdapter,
}));
