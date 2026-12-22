import type { INestApplication } from '@nestjs/common';

import type {
  BunBodyParserOptionsMap,
  BunBodyParserType,
  BunUrlencodedParserOptions,
  FormParser,
} from './body-parser.ts';

/**
 * An application on BunAdapter.
 *
 * @example
 * const app = await NestFactory.create<NestBunApplication>(AppModule, new BunAdapter());
 * app.useBodyParser('json', { limit: '1mb' });
 */
export interface NestBunApplication extends INestApplication {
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
