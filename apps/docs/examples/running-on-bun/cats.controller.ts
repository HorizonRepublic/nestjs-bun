import { Controller, Get, Query } from '@nestjs/common';

import type { CatFilter } from './cat-filter.ts';
import { CatsService } from './cats.service.ts';

@Controller('cats')
export class CatsController {
  constructor(private readonly cats: CatsService) {}

  @Get()
  find(@Query() filter: CatFilter) {
    return this.cats.find(filter);
  }
}
