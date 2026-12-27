import { Controller, Get, Module, Param } from '@nestjs/common';

@Controller('cats')
class CatsController {
  @Get(':name')
  public findOne(@Param('name') name: string): object {
    return { name, breed: 'Maine Coon' };
  }
}

@Module({ controllers: [CatsController] })
export class AppModule {}
