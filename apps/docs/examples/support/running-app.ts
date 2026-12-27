import type { INestApplication } from '@nestjs/common';

/** Starts an example on a free port, and closes it at the end of the block that uses it. */
export class RunningApp implements AsyncDisposable {
  private constructor(
    private readonly app: INestApplication,
    public readonly url: string,
  ) {}

  public static async start(app: INestApplication): Promise<RunningApp> {
    await app.listen(0, '127.0.0.1');

    return new RunningApp(app, await app.getUrl());
  }

  public async fetch(path: string, init?: RequestInit): Promise<Response> {
    return fetch(this.url + path, init);
  }

  public async [Symbol.asyncDispose](): Promise<void> {
    await this.app.close();
  }
}
