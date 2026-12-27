import { Body, Controller, Post } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  @Post()
  create(@Body() cat: object) {
    return { received: cat };
  }
}
