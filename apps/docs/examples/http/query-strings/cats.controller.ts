import { Controller, Get, Query } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  @Get()
  find(@Query() query: Record<string, unknown>) {
    return query;
  }
}
