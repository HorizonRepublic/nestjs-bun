// Copied from nestjs/nest v12.7.3, integration/graceful-shutdown/src/app.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
  @Get('slow')
  async slow() {
    // Simulate work
    await new Promise(resolve => setTimeout(resolve, 500));
    return 'ok';
  }
}
