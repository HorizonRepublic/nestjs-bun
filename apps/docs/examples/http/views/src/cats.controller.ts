import { Controller, Get, Param, Render } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  @Get(':name')
  @Render('cat')
  findOne(@Param('name') name: string) {
    return { name, breed: 'Maine Coon' };
  }
}
