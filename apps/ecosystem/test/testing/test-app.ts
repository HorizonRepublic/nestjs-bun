import type { INestApplication, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '@nestjs-bun/platform';

/** Starts one module on either adapter, so that a package is held to the same answers on both. */
export abstract class TestApp {
  private static readonly host = '127.0.0.1';

  public static readonly adapters: readonly [string, () => AbstractHttpAdapter][] = [
    ['BunAdapter', (): AbstractHttpAdapter => new BunAdapter()],
    ['NodeAdapter', (): AbstractHttpAdapter => new NodeAdapter()],
  ];

  /** For a worker, which can be told only the name. */
  public static createAdapter(name: string): AbstractHttpAdapter {
    const [, create] = TestApp.adapters.find(([known]) => known === name) ?? [];

    if (create === undefined) throw new TypeError(`"${name}" is no adapter; see TestApp.adapters.`);

    return create();
  }

  public static async start(
    module: Type,
    adapter: AbstractHttpAdapter,
    configure?: (app: INestApplication) => void,
  ): Promise<INestApplication> {
    const app = await NestFactory.create(module, adapter, { logger: false, abortOnError: false });

    configure?.(app);
    await app.listen(0, TestApp.host);

    return app;
  }

  public static async post(
    app: INestApplication,
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    return fetch(`${await app.getUrl()}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  }
}
