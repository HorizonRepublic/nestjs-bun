import { Controller, Get, Req, Res } from '@nestjs/common';

import type { BunHttpRequest, BunHttpResponse } from '@nestjs-bun/platform';

interface Visit {
  readonly cat: unknown;
  readonly visitor: string | undefined;
}

@Controller('cats')
export class CatsController {
  @Get(':name')
  public visit(
    @Req() request: BunHttpRequest,
    @Res({ passthrough: true }) response: BunHttpResponse,
  ): Visit {
    const { name } = request.params;

    response.cookie('lastCat', name, {
      maxAge: 60_000,
      httpOnly: true,
      secure: true,
    });

    return { cat: name, visitor: request.ip };
  }
}
