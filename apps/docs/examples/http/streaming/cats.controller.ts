import { Controller, Get } from '@nestjs/common';

@Controller('cats')
export class CatsController {
  // #region list
  @Get()
  async *list() {
    yield { name: 'Tom' };
    yield { name: 'Mia' };
  }
  // #endregion

  // #region page
  @Get('page')
  page() {
    return new Response('<p>Tom sleeps.</p>', {
      headers: { 'Content-Type': 'text/html' },
    });
  }
  // #endregion
}
