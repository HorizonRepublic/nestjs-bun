import type { AbstractHttpAdapter } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';

import type { BenchApp } from '../../ecosystem/types/bench-app.ts';
import type { ListenAddress } from '../../types/listen-address.ts';

/** Starts an application of Nest the same way for every adapter. */
export abstract class NestServer {
  public static async start(
    benchApp: BenchApp,
    adapter: AbstractHttpAdapter,
    { host, port }: ListenAddress,
  ): Promise<void> {
    const app = await NestFactory.create(benchApp.module, adapter, { logger: ['error', 'warn'] });

    benchApp.configure?.(app);
    await app.listen(port, host);
  }
}
