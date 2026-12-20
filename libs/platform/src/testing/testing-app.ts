import type { INestApplication, Type } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '../adapters/bun.adapter.ts';

/** Nest applications on BunAdapter for tests. */
export abstract class TestingApp {
  /** An application with the given controllers, initialised but not listening. */
  public static async create(...controllers: Type[]): Promise<INestApplication> {
    @Module({ controllers })
    class TestModule {}

    const app = await NestFactory.create(TestModule, new BunAdapter(), { logger: false });

    await app.init();

    return app;
  }
}
