import { Module } from '@nestjs/common';
import type { ModuleMetadata } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { io } from 'socket.io-client';
import type { ManagerOptions, Socket, SocketOptions } from 'socket.io-client';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunAdapterOptions, NestBunApplication } from '@nestjs-bun/platform';

import { BunIoAdapter } from '../adapters/bun-io-adapter.ts';
import type { BunIoAdapterOptions } from '../types/options.ts';

/** An application with Socket.IO gateways on a free port, and the official client for it. */
export class TestingSockets {
  private readonly clients: Socket[] = [];

  private constructor(
    public readonly app: NestBunApplication,
    public readonly port: number,
  ) {}

  public static async start(
    metadata: ModuleMetadata,
    options: BunIoAdapterOptions = {},
    http: BunAdapterOptions = {},
  ): Promise<TestingSockets> {
    @Module(metadata)
    class TestModule {}

    const app = await NestFactory.create<NestBunApplication>(TestModule, new BunAdapter(http), {
      logger: false,
      abortOnError: false,
    });

    app.useWebSocketAdapter(new BunIoAdapter(app, options));

    try {
      await app.listen(0, '127.0.0.1');
    } catch (error) {
      // Its gateways may listen on ports of their own already
      await app.close();

      throw error;
    }

    return TestingSockets.attach(app);
  }

  /** For an application that listens already. */
  public static attach(app: NestBunApplication): TestingSockets {
    return new TestingSockets(app, app.getHttpServer().address()?.port ?? 0);
  }

  public connect(
    namespace = '/',
    options: Partial<ManagerOptions & SocketOptions> = {},
    port: number = this.port,
  ): Socket {
    const client = io(`http://127.0.0.1:${port}${namespace}`, {
      forceNew: true,
      reconnection: false,
      ...options,
    });

    this.clients.push(client);

    return client;
  }

  /** Resolves with what the event brings first. */
  public static once(client: Socket, event: string): Promise<unknown> {
    return new Promise((resolve) => {
      client.once(event, resolve);
    });
  }

  /** For what no event tells; the timeout of the test ends it. */
  public static async until(isDone: () => boolean): Promise<void> {
    // oxlint-disable-next-line no-await-in-loop -- looks again after a pause
    while (!isDone()) await Bun.sleep(1);
  }

  public async open(
    namespace?: string,
    options?: Partial<ManagerOptions & SocketOptions>,
    port?: number,
  ): Promise<Socket> {
    const client = this.connect(namespace, options, port);

    await new Promise<void>((resolve, reject) => {
      client.once('connect', resolve);
      client.once('connect_error', reject);
    });

    return client;
  }

  /** One request to the engine, whose answer the client would hide. */
  public ask(query: string, init?: RequestInit): Promise<Response> {
    return fetch(`http://127.0.0.1:${this.port}/socket.io/?EIO=4&${query}`, init);
  }

  public async close(): Promise<void> {
    for (const client of this.clients) client.disconnect();

    await this.app.close();
  }
}
