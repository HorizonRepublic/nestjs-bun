import type { Logger } from '@nestjs/common';

import type { RouteHandler } from '../types/route.ts';

/** Finds the routes with decorators of `@nestjs/platform-fastify` that do nothing here. */
export class FastifyDecorators {
  // The keys of that package, which an application need not have installed
  private static readonly names: ReadonlyMap<string, string> = new Map([
    ['__fastify_route_schema__', '@RouteSchema()'],
    ['__fastify_route_constraints__', '@RouteConstraints()'],
  ]);

  private readonly found = new Set<string>();

  /** Nest names the handler "SomeController.find", and copies the metadata of the method to it. */
  public inspect(handler: RouteHandler): void {
    for (const [key, name] of FastifyDecorators.names) {
      if (Reflect.hasMetadata(key, handler)) this.found.add(`${name} of ${handler.name}`);
    }
  }

  /** One line for all routes since the last call, if there are any. */
  public warn(logger: Logger): void {
    if (this.found.size === 0) return;

    const list = [...this.found].join(', ');

    this.found.clear();

    logger.warn(
      `These decorators of @nestjs/platform-fastify do nothing on BunAdapter: ${list}. Nothing is checked by them, and no field is left out of answers; use pipes, interceptors and host or version of Nest instead.`,
    );
  }
}
