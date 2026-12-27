import { Controller, Get, Req, Res } from '@nestjs/common';

import type { BunHttpRequest, BunHttpResponse } from '@nestjs-bun/platform';

@Controller('cats')
export class CatsController {
  // #region passthrough
  @Get()
  findAll(@Res({ passthrough: true }) response: BunHttpResponse) {
    response.set('Cache-Control', 'max-age=60');

    return ['Tom', 'Mia'];
  }
  // #endregion

  // #region whole
  @Get('picture')
  showPicture(@Res() response: BunHttpResponse) {
    response.status(200).type('html').send('<p>=^..^=</p>');
  }
  // #endregion

  // #region cookie
  @Get('favorite')
  rememberCat(@Res({ passthrough: true }) response: BunHttpResponse) {
    const options = { httpOnly: true, secure: true, sameSite: 'lax' } as const;

    response.cookie('favorite', 'Tom', options);

    return { favorite: 'Tom' };
  }
  // #endregion

  // #region signal
  @Get('facts')
  async findFacts(@Req() request: BunHttpRequest) {
    const { signal } = request;
    const facts = await fetch('https://facts.example.com/cats', { signal });

    return facts.json();
  }
  // #endregion
}
