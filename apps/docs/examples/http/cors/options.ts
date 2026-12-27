import type { NestBunApplication } from '@nestjs-bun/platform';

/** The variations of the page, each in place of the one in main.ts. */
export abstract class CorsExamples {
  public static allowSeveral(this: void, app: NestBunApplication): void {
    // #region several
    app.enableCors({
      origin: ['https://app.example.com', /^https:\/\/pr-\d+\.example\.com$/],
    });
    // #endregion
  }

  public static allowCookies(this: void, app: NestBunApplication): void {
    // #region credentials
    app.enableCors({
      origin: ['https://app.example.com'],
      credentials: true,
    });
    // #endregion
  }

  public static limitPreflight(this: void, app: NestBunApplication): void {
    // #region preflight
    app.enableCors({
      origin: 'https://app.example.com',
      methods: ['GET', 'POST'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      maxAge: 600,
    });
    // #endregion
  }

  public static choosePerRequest(this: void, app: NestBunApplication): void {
    // #region per-request
    app.enableCors((request, callback) => {
      const isPublic = request.path.startsWith('/cats');

      callback(null, { origin: isPublic ? '*' : 'https://app.example.com' });
    });
    // #endregion
  }
}
