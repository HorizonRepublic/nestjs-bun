import type { CorsOptions, CorsOptionsDelegate, INestApplication } from '@nestjs/common';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpServer } from '../adapters/bun-http-server.ts';
import type { InjectChain } from '../inject/inject-chain.ts';
import type {
  BunBodyParserOptionsMap,
  BunBodyParserType,
  BunUrlencodedParserOptions,
  FormParser,
} from './body-parser.ts';
import type { InjectOptions } from './inject.ts';
import type { BunListenOptions } from './listen.ts';
import type { BunStaticAssetsOptions } from './static-assets.ts';
import type { BunViewOptions } from './views.ts';

/**
 * An application on BunAdapter.
 *
 * @example
 * const app = await NestFactory.create<NestBunApplication>(AppModule, new BunAdapter());
 * app.useBodyParser('json', { limit: '1mb' });
 *
 * @publicApi
 */
export interface NestBunApplication extends INestApplication {
  /** Lets pages of other origins read the answers; a function chooses the options for each request. */
  enableCors(options?: CorsOptions | CorsOptionsDelegate<BunHttpRequest>): void;

  /** Listens on a port of a host, on a Unix socket ("/run/app.sock"), or as an object says. */
  listen(target: number | string | BunListenOptions, callback?: () => void): Promise<BunHttpServer>;
  listen(port: number | string, hostname: string, callback?: () => void): Promise<BunHttpServer>;

  /** Answers a request without a server, for tests; needs `app.init()` before. */
  inject(options?: string | InjectOptions): InjectChain;

  /** Serves the files of a folder: `app.useStaticAssets('public', { prefix: '/assets' })`. */
  useStaticAssets(folder: string, options?: BunStaticAssetsOptions): this;

  /** Chooses the engine of `@Render()`: `'ejs'`, or `{ engine: { ejs }, root: 'views' }`. */
  setViewEngine(engine: string | BunViewOptions): this;

  /** The folder of the views, or several. */
  setBaseViewsDir(folders: string | readonly string[]): this;

  /** A value every view gets, unless `response.locals` or the handler give another. */
  setLocal(name: string, value: unknown): void;

  /** Parses forms with a function of yours, such as `(text) => qs.parse(text)`. */
  useBodyParser(
    type: 'urlencoded',
    options: BunUrlencodedParserOptions,
    parseForm: FormParser,
  ): this;

  /** Adds a body parser; it replaces the default one of the same name. */
  useBodyParser<Type extends BunBodyParserType>(
    type: Type,
    options?: BunBodyParserOptionsMap[Type],
  ): this;
}
