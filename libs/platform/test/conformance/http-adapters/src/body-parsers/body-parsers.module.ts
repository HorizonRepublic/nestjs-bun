// Copied from nestjs/nest v12.7.6, integration/http-adapters/src/body-parsers/body-parsers.module.ts. MIT License, see LICENSE.
import { Body, Controller, Module, Post } from '@nestjs/common';

@Controller()
export class EchoController {
  @Post('echo')
  echo(@Body() body: unknown) {
    return typeof body === 'string' ? body : JSON.stringify(body ?? null);
  }
}

@Module({ controllers: [EchoController] })
export class BodyParsersModule {}
