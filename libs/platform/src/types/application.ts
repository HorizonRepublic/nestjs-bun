import type { INestApplication } from '@nestjs/common';

import type { InjectChain } from '../inject/inject-chain.ts';
import type {
  BunBodyParserOptionsMap,
  BunBodyParserType,
  BunUrlencodedParserOptions,
  FormParser,
} from './body-parser.ts';
import type { InjectOptions } from './inject.ts';

/**
 * An application on BunAdapter.
 *
 * @example
 * const app = await NestFactory.create<NestBunApplication>(AppModule, new BunAdapter());
 * app.useBodyParser('json', { limit: '1mb' });
 */
export interface NestBunApplication extends INestApplication {
  /** Answers a request without a server, for tests; needs `app.init()` before. */
  inject(options?: string | InjectOptions): InjectChain;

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
