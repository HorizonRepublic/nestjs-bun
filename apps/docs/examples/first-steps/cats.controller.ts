import { Controller, Get, Param } from '@nestjs/common';

import { CatsService } from './cats.service.ts';

@Controller('cats')
export class CatsController {
  constructor(private readonly cats: CatsService) {}

  @Get(':name')
  findOne(@Param('name') name: string) {
    return { name, breed: this.cats.findBreed(name) };
  }
}
