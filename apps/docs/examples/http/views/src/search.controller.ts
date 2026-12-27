import { Controller, Get, Query, Render } from '@nestjs/common';

@Controller('search')
export class SearchController {
  // #region unsafe
  @Get('unsafe')
  @Render('cat')
  findUnsafe(@Query() query: Record<string, string>) {
    return query;
  }
  // #endregion

  // #region safe
  @Get()
  @Render('cat')
  find(@Query('name') name: string, @Query('breed') breed: string) {
    return { name, breed };
  }
  // #endregion
}
