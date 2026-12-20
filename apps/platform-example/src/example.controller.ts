import { Body, Controller, Get, Param, Post, Query, Redirect } from '@nestjs/common';

/** Routes that cover the reply paths the adapter supports today. */
@Controller()
export class ExampleController {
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

  @Get('docs')
  @Redirect('https://docs.nestjs.com')
  public docs(): void {}
}
