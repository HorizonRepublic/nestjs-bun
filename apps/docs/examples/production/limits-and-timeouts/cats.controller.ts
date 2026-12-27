import { Body, Controller, Get, Param, Post } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  @Post()
  create(@Body() cat: Record<string, unknown>) {
    return cat;
  }

  @Get(':name')
  findOne(@Param('name') name: string) {
    return { name };
  }
}
