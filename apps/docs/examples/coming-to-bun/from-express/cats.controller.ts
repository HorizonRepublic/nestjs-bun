import { Body, Controller, Get, Header, Param, Post } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  @Get(':name')
  public findOne(@Param('name') name: string): object {
    return { name, breed: 'Maine Coon' };
  }

  @Post()
  public create(@Body() cat: unknown): unknown {
    return cat;
  }

  @Get(':name/card')
  @Header('Content-Type', 'text/html')
  public showCard(): string {
    return '<h1>A cat</h1>';
  }
}
