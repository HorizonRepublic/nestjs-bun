import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';

/** The same routes on every target, matching the raw Bun.serve baseline. */
@Controller()
export class BenchController {
  @Get()
  public root(): string {
    return 'ok';
  }

  @Get('json')
  public json(): { hello: string } {
    return { hello: 'world' };
  }

  @Get('users/:id')
  public user(
    @Param('id') id: string,
    @Query('q') q: string | undefined,
  ): { id: string; q: string | undefined } {
    return { id, q };
  }

  @Post('echo')
  public echo(@Body() body: unknown): unknown {
    return body;
  }
}
