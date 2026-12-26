import type { AbstractHttpAdapter } from '@nestjs/core';

import { UnknownAdapterError } from './errors/unknown-adapter.error.ts';

/** The adapters a benchmark server can start with. */
export abstract class BenchAdapters {
  // Each is imported only when chosen, so no target pays for loading the others
  private static readonly factories: Readonly<Record<string, () => Promise<AbstractHttpAdapter>>> =
    {
      bun: async () => new (await import('@nestjs-bun/platform')).BunAdapter(),
      node: async () => new (await import('@nestjs/platform-node')).NodeAdapter(),
      express: async () => new (await import('@nestjs/platform-express')).ExpressAdapter(),
      fastify: async () => new (await import('@nestjs/platform-fastify')).FastifyAdapter(),
    };

  public static async create(name: string): Promise<AbstractHttpAdapter> {
    const createAdapter = BenchAdapters.factories[name];

    if (createAdapter === undefined) {
      throw new UnknownAdapterError(name, Object.keys(BenchAdapters.factories));
    }

    return createAdapter();
  }
}
