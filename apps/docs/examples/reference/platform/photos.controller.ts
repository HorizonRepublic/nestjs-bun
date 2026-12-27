import { Controller, Get, Param, Res } from '@nestjs/common';

import { SendFileError } from '@nestjs-bun/platform';
import type { BunHttpResponse } from '@nestjs-bun/platform';

@Controller('photos')
export class PhotosController {
  // #region show
  @Get(':name')
  public show(
    @Param('name') name: string,
    @Res() response: BunHttpResponse,
  ): void {
    response.sendFile(`${name}.jpg`, { root: 'photos' }, (error) => {
      if (error instanceof SendFileError) {
        response
          .status(error.statusCode)
          .json({ message: `No photo of ${name}` });
      }
    });
  }
  // #endregion
}
