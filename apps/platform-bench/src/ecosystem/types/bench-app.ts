import type { INestApplication, Type } from '@nestjs/common';

/** An application with one package of the ecosystem in the way of each request. */
export interface BenchApp {
  readonly module: Type;
  configure?(app: INestApplication): void;
}
