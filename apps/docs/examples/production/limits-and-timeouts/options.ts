import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';

/** The variations of the page, each in place of the one in main.ts. */
export abstract class LimitExamples {
  public static acceptLongParams(): BunAdapter {
    // #region params
    const adapter = new BunAdapter({ maxParamLength: 500 });
    // #endregion

    return adapter;
  }

  public static keepConnections(): BunAdapter {
    // #region idle
    const adapter = new BunAdapter({ idleTimeout: 75_000 });
    // #endregion

    return adapter;
  }

  public static waitForUploads(): BunAdapter {
    // #region body
    const adapter = new BunAdapter({ bodyTimeout: 120_000 });
    // #endregion

    return adapter;
  }

  public static useNodeNames(app: NestBunApplication): void {
    // #region node
    app.getHttpServer().keepAliveTimeout = 75_000;
    // #endregion
  }
}
