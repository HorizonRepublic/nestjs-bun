// Copied from nestjs/nest v12.7.3, integration/versioning/src/app-v2.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller({
  version: '2',
})
export class AppV2Controller {
  @Get('/')
  helloWorldV2() {
    return 'Hello World V2!';
  }

  @Get('/:param/hello')
  paramV1() {
    return 'Parameter V2!';
  }
}
