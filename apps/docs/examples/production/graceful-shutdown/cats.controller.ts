import { Controller, Get, Logger, Param } from '@nestjs/common';

import { CatsRepository } from './cats.repository.ts';

@Controller('cats')
export class CatsController {
  private readonly logger = new Logger(CatsController.name);

  constructor(private readonly cats: CatsRepository) {}

  @Get(':name/nap')
  async nap(@Param('name') name: string) {
    this.logger.log(`${name} falls asleep`);
    await Bun.sleep(8000);
    this.logger.log(`${name} wakes up`);

    return this.cats.saveNap(name);
  }
}
