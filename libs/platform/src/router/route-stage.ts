import { MiddlewareStack } from '../middleware/middleware-stack.ts';
import type { RouteHandler } from '../types/route.ts';
import { RouteTable } from './route-table.ts';

/**
 * Middleware, and the routes that were added after it.
 *
 * Why: as in Express, a route does not wait for middleware that came later, such as the
 * routes of Swagger. Middleware after a route opens the next stage.
 */
export class RouteStage {
  public readonly middleware: MiddlewareStack;
  public readonly table: RouteTable;
  private follower: RouteStage | null = null;

  public constructor(
    private readonly readBody: RouteHandler,
    maxParamLength: number,
  ) {
    this.middleware = new MiddlewareStack(readBody);
    this.table = new RouteTable(maxParamLength);
  }

  /** Where a request goes on that no route here has answered. */
  public get next(): RouteStage | null {
    return this.follower;
  }

  public append(): RouteStage {
    this.follower = new RouteStage(this.readBody, this.table.maxParamLength);

    return this.follower;
  }
}
