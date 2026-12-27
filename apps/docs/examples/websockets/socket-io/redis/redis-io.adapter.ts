/* oxlint-disable eslint/no-restricted-imports -- the client that the package for Redis takes */
// #region adapter
import { Logger } from '@nestjs/common';
import type { INestApplicationContext } from '@nestjs/common';

import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';

import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';
import type { IoServerOptions } from '@nestjs-bun/platform-socket.io';

export class RedisIoAdapter extends BunIoAdapter {
  private constructor(
    app: INestApplicationContext,
    private readonly redis: ReturnType<typeof createAdapter>,
  ) {
    super(app);
  }

  static async connect(
    app: INestApplicationContext,
    url: string,
  ): Promise<RedisIoAdapter> {
    const publisher = createClient({ url });
    const subscriber = publisher.duplicate();

    const logger = new Logger(RedisIoAdapter.name);

    // Without a listener, a lost connection would end the process
    for (const client of [publisher, subscriber]) {
      client.on('error', (error) => {
        logger.error(error);
      });
    }

    await Promise.all([publisher.connect(), subscriber.connect()]);

    return new RedisIoAdapter(app, createAdapter(publisher, subscriber));
  }

  override createIOServer(port: number, options?: IoServerOptions) {
    return super.createIOServer(port, options).adapter(this.redis);
  }
}
// #endregion
