import { Controller, Cookies, Get, Param, Put, Res } from '@nestjs/common';

import type { BunHttpResponse } from '@nestjs-bun/platform';

@Controller('preferences')
export class PreferencesController {
  @Get()
  read(@Cookies('theme') theme = 'light') {
    return { theme };
  }

  @Put(':theme')
  save(
    @Param('theme') theme: string,
    @Res({ passthrough: true }) response: BunHttpResponse,
  ) {
    response.cookie('theme', theme, {
      sameSite: 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    return { theme };
  }
}
