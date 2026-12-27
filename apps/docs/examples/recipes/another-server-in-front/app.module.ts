import { Body, Controller, Get, Module, Param, Post } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  @Get(':name')
  find(@Param('name') name: string) {
    return { name, breed: 'Maine Coon' };
  }

  @Post()
  create(@Body() cat: object) {
    return cat;
  }
}

@Module({ controllers: [CatsController] })
export class AppModule {}
