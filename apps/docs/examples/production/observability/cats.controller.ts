import { Controller, Get, Logger, Param } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  private readonly logger = new Logger(CatsController.name);

  @Get(':name')
  find(@Param('name') name: string) {
    this.logger.log(`Looking for ${name}`);

    return { name, breed: 'Maine Coon' };
  }
}
