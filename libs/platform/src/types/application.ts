import type { INestApplication } from '@nestjs/common';

import type { BunBodyParserOptionsMap, BunBodyParserType } from './body-parser.ts';

/**
 * An application on BunAdapter.
 *
 * @example
 * const app = await NestFactory.create<NestBunApplication>(AppModule, new BunAdapter());
 * app.useBodyParser('json', { limit: '1mb' });
 */
export interface NestBunApplication extends INestApplication {
  /** Adds a body parser; it replaces the default one of the same name. */
  useBodyParser<Type extends BunBodyParserType>(
    type: Type,
    options?: BunBodyParserOptionsMap[Type],
  ): this;
}
