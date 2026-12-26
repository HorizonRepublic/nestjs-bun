import { Controller, Get, Module } from '@nestjs/common';

import compression from 'compression';

import type { BenchApp } from './types/bench-app.ts';

// Answers under 1 KB are not compressed
const cats = Array.from({ length: 50 }, (_, id) => ({
  id,
  name: `cat ${id}`,
  breed: 'Maine Coon',
}));

@Controller()
class CatController {
  @Get('cats')
  public list(): object[] {
    return cats;
  }
}

@Module({ controllers: [CatController] })
class CatModule {}

export const app: BenchApp = {
  module: CatModule,
  configure: (created) => {
    created.use(compression());
  },
};
