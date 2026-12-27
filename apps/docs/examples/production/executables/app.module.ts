import { Controller, Get, Module, Param } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  @Get(':name')
  find(@Param('name') name: string) {
    return { name, breed: 'Maine Coon' };
  }
}

@Module({ controllers: [CatsController] })
export class AppModule {}
