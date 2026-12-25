// Copied from nestjs/nest v12.7.6, integration/cors/src/app.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller()
export class AppController {
  @Get()
  getGlobals() {
    return '';
  }
}
