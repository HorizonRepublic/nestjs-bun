import { Controller, Get, Module, Param, ParseIntPipe } from '@nestjs/common';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import { CatStore } from '../cat-store.ts';

@Controller('cats')
class StoredCatController {
  public constructor(private readonly store: CatStore) {}

  @Get(':id')
  public show(@Param('id', ParseIntPipe) id: number): object | undefined {
    return this.store.find(id);
  }
}

@Module({ controllers: [StoredCatController], providers: [CatStore] })
class StoreModule {}

export const app: BenchApp = { module: StoreModule };
