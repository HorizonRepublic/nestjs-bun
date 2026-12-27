import type { BenchApp } from '../../ecosystem/types/bench-app.ts';
import { UnknownLabNameError } from '../errors/unknown-lab-name.error.ts';
import type { NestPlatform } from '../types/target.ts';

type AppLoader = (platform: NestPlatform) => Promise<BenchApp>;

/** The applications of Nest that scenarios run, each loaded only when it is asked for. */
export abstract class LabApps {
  // Written out, so that the bundler finds each of them
  private static readonly loaders: Readonly<Record<string, AppLoader>> = {
    core: async () => (await import('./apps/core.app.ts')).app,
    enhancers: async () => (await import('./apps/enhancers.app.ts')).app,
    content: async () => (await import('./apps/content.app.ts')).app,
    events: async () => (await import('./apps/events.app.ts')).app,
    routes: async () => (await import('./apps/routes.app.ts')).app,
    upload: async (platform) => (await import('./apps/upload.app.ts')).createApp(platform),
    sqlite: async () => (await import('./apps/sqlite.app.ts')).app,
    graphql: async () => (await import('./apps/graphql.app.ts')).app,
    noop: async () => (await import('./apps/noop.app.ts')).createApp(1),
    'noop-ten': async () => (await import('./apps/noop.app.ts')).createApp(10),
    cors: async () => (await import('./apps/cors.app.ts')).app,
    'cookie-parser': async () => (await import('./apps/cookie-parser.app.ts')).app,
    stack: async () => (await import('./apps/stack.app.ts')).app,
    messages: async (platform) => (await import('./apps/messages.app.ts')).createApp(platform),
    rooms: async (platform) => (await import('./apps/rooms.app.ts')).createApp(platform),
    'class-validator': async () => (await import('../../ecosystem/class-validator.app.ts')).app,
    zod: async () => (await import('../../ecosystem/zod.app.ts')).app,
    helmet: async () => (await import('../../ecosystem/helmet.app.ts')).app,
    compression: async () => (await import('../../ecosystem/compression.app.ts')).app,
    'express-session': async () => (await import('../../ecosystem/express-session.app.ts')).app,
    'passport-jwt': async () => (await import('../../ecosystem/passport-jwt.app.ts')).app,
    throttler: async () => (await import('../../ecosystem/throttler.app.ts')).app,
    'nestjs-cls': async () => (await import('../../ecosystem/nestjs-cls.app.ts')).app,
    'nestjs-pino': async () => (await import('../../ecosystem/nestjs-pino.app.ts')).app,
    sentry: async () => (await import('../../ecosystem/sentry.app.ts')).app,
  };

  public static async load(name: string, platform: NestPlatform): Promise<BenchApp> {
    const loadApp = LabApps.loaders[name];

    if (loadApp === undefined) {
      throw new UnknownLabNameError('application', name, Object.keys(LabApps.loaders));
    }

    return loadApp(platform);
  }
}
