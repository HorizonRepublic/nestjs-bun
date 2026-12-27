import { Controller, Get, ParseIntPipe, Query } from '@nestjs/common';

// oxlint-disable-next-line local/no-enum -- the page is about them
export enum Size {
  Small = 1,
  Large = 2,
}

// #region controller
@Controller('sizes')
export class SizeController {
  @Get()
  show(@Query('size', ParseIntPipe) size: Size) {
    return { isLarge: size === Size.Large };
  }
}
// #endregion
