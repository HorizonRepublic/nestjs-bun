import { UnknownLabNameError } from '../errors/unknown-lab-name.error.ts';
import type { NestPlatform } from '../types/target.ts';

/** The adapters of Nest by name. */
export abstract class NestPlatforms {
  private static readonly all: readonly NestPlatform[] = ['bun', 'node', 'express', 'fastify'];

  public static read(name: string): NestPlatform {
    const platform = NestPlatforms.all.find((known) => known === name);

    if (platform === undefined) throw new UnknownLabNameError('platform', name, NestPlatforms.all);

    return platform;
  }
}
