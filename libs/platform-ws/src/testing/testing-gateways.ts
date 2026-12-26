import { Module } from '@nestjs/common';
import type { ModuleMetadata, NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';

import { BunWsAdapter } from '../adapters/bun-ws-adapter.ts';
import type { BunWsAdapterOptions } from '../types/options.ts';

/** An application with gateways, listening on a free port. */
export class TestingGateways {
  private constructor(
    public readonly app: NestBunApplication,
    public readonly port: number,
  ) {}

  public static async start(
    metadata: ModuleMetadata,
    options: BunWsAdapterOptions = {},
    appOptions: NestApplicationOptions = {},
  ): Promise<TestingGateways> {
    @Module(metadata)
    class TestModule {}

    const app = await NestFactory.create<NestBunApplication>(TestModule, new BunAdapter(), {
      logger: false,
      abortOnError: false,
      ...appOptions,
    });

    app.useWebSocketAdapter(new BunWsAdapter(app, options));

    try {
      await app.listen(0, '127.0.0.1');
    } catch (error) {
      // Its gateways may listen on ports of their own already
      await app.close();

      throw error;
    }

    return new TestingGateways(app, app.getHttpServer().address()?.port ?? 0);
  }

  public buildUrl(path = '/'): string {
    return `ws://127.0.0.1:${this.port}${path}`;
  }
}
