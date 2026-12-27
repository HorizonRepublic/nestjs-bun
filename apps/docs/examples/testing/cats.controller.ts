import { Body, Controller, Post } from '@nestjs/common';

import { CatsService } from './cats.service.ts';

@Controller('cats')
export class CatsController {
  constructor(private readonly cats: CatsService) {}

  @Post()
  create(@Body('name') name: string) {
    return this.cats.add(name);
  }
}
