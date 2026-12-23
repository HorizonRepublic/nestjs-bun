// Copied from nestjs/nest v12.7.3, integration/versioning/src/app-v1.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller({
  version: '1',
})
export class AppV1Controller {
  @Get('/')
  helloWorldV1() {
    return 'Hello World V1!';
  }

  @Get('/:param/hello')
  paramV1() {
    return 'Parameter V1!';
  }
}
