import { Controller, Get, UseGuards } from '@nestjs/common';

import { OwnerGuard } from './owner.guard.ts';

@Controller('cats')
export class CatsController {
  @Get(':name')
  @UseGuards(OwnerGuard)
  public findOne(): string {
    return 'one cat, for its owner';
  }

  @Get('export')
  public exportAll(): string {
    return 'all cats, for everybody';
  }
}
