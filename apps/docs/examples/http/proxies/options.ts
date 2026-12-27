import { BunAdapter } from '@nestjs-bun/platform';

/** The variations of the page, each in place of the one in main.ts. */
export abstract class ProxyExamples {
  public static countProxies(): BunAdapter {
    // #region hops
    const adapter = new BunAdapter({ trustProxy: (_address, hop) => hop < 1 });
    // #endregion

    return adapter;
  }
}
