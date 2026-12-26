import { Body, Controller, Module, Post, StandardSchemaValidationPipe } from '@nestjs/common';

import * as z from 'zod';

import type { BenchApp } from './types/bench-app.ts';

const itemSchema = z.object({ name: z.string(), tags: z.array(z.string()), n: z.int() });

@Controller()
class ItemController {
  @Post('items')
  public create(@Body({ schema: itemSchema }) item: z.infer<typeof itemSchema>): object {
    return item;
  }
}

@Module({ controllers: [ItemController] })
class ItemModule {}

export const app: BenchApp = {
  module: ItemModule,
  configure: (created) => {
    created.useGlobalPipes(new StandardSchemaValidationPipe());
  },
};
