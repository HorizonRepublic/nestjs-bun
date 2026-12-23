import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';

// oxlint-disable-next-line no-restricted-imports -- only bun:test replaces modules
import { mock } from 'bun:test';

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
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

// @nestjs/core has a copy of its own, as the package manager keeps one per set of peers
const core = realpathSync(Bun.resolveSync('@nestjs/core', import.meta.dir));

const copies = [import.meta.dir, dirname(core)].map((from) =>
  Bun.resolveSync('@nestjs/platform-express', from),
);

for (const path of new Set(copies)) {
  void mock.module(path, () => ({ ...platformExpress, ExpressAdapter: DefaultAdapter }));
}

void mock.module('@nestjs/platform-fastify', () => ({
  ...platformFastify,
  FastifyAdapter: RefusedAdapter,
}));

@Module({})
class EmptyModule {}

// Another copy would run the suite on Express, and every case would seem to pass
const probe = await NestFactory.create(EmptyModule, { logger: false });

if (!(probe.getHttpAdapter() instanceof TargetAdapter)) {
  throw new TypeError('An application without an adapter does not run on the target adapter');
}
