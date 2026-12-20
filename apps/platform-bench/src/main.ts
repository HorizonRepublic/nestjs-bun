import type { AbstractHttpAdapter } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';

import { BenchModule } from './bench.module.ts';
import { UnknownAdapterError } from './errors/unknown-adapter.error.ts';

// Each adapter is imported only when chosen, so no target pays for loading the others
const adapters: Record<string, () => Promise<AbstractHttpAdapter>> = {
  bun: async () => new (await import('@nestjs-bun/platform')).BunAdapter(),
  node: async () => new (await import('@nestjs/platform-node')).NodeAdapter(),
  express: async () => new (await import('@nestjs/platform-express')).ExpressAdapter(),
  fastify: async () => new (await import('@nestjs/platform-fastify')).FastifyAdapter(),
};

const [, , adapterName = 'bun', port = '4000'] = process.argv;
const createAdapter = adapters[adapterName];

if (createAdapter === undefined) throw new UnknownAdapterError(adapterName, Object.keys(adapters));

const app = await NestFactory.create(BenchModule, await createAdapter(), {
  logger: ['error', 'warn'],
});

await app.listen(Number(port), '127.0.0.1');

process.on('SIGTERM', () => {
  void app.close().then(() => process.exit(0));
});
