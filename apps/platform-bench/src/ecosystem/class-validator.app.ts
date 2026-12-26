import { Body, Controller, Module, Post, ValidationPipe } from '@nestjs/common';

import { IsInt, IsString } from 'class-validator';

import type { BenchApp } from './types/bench-app.ts';

class CreateItem {
  @IsString()
  public name!: string;

  @IsString({ each: true })
  public tags!: string[];

  @IsInt()
  public n!: number;
}

@Controller()
class ItemController {
  @Post('items')
  public create(@Body() { name, tags, n }: CreateItem): object {
    return { name, tags, n };
  }
}

@Module({ controllers: [ItemController] })
class ItemModule {}

export const app: BenchApp = {
  module: ItemModule,
  configure: (created) => {
    created.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  },
};
