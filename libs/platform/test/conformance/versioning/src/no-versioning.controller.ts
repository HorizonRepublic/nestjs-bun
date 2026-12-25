// Copied from nestjs/nest v12.7.6, integration/versioning/src/no-versioning.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller('foo')
export class NoVersioningController {
  @Get('/bar')
  helloFoo() {
    return 'Hello FooBar!';
  }
}
