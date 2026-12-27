import { Controller, Get, Param, Res } from '@nestjs/common';

import { BunHttpResponse } from '@nestjs-bun/platform';

// #region controller
@Controller('cats')
export class CatsController {
  @Get(':name')
  public findOne(
    @Param('name') name: string,
    @Res() response: BunHttpResponse,
  ): void {
    if (name !== 'Tom') {
      response.status(404).send('No such cat');

      return;
    }

    response.send('Tom, a Maine Coon');
  }
}
// #endregion
