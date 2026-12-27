import { Controller, Get, Module, Param } from '@nestjs/common';
import type { Type } from '@nestjs/common';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import { LabContent } from '../../content/lab-content.ts';

const createController = (index: number): Type => {
  @Controller(LabContent.buildRoutePath(index))
  class EntryController {
    @Get(':id')
    public show(@Param('id') id: string): object {
      return { entry: index, id };
    }
  }

  return EntryController;
};

@Module({
  controllers: Array.from({ length: LabContent.routeCount }, (_, index) => createController(index)),
})
class RoutesModule {}

export const app: BenchApp = { module: RoutesModule };
