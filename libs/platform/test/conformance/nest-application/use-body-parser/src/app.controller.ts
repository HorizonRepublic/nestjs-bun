// Copied from nestjs/nest v12.7.6, integration/nest-application/use-body-parser/src/app.controller.ts. MIT License, see LICENSE.
import { Controller, Post, Req, type RawBodyRequest } from '@nestjs/common';
import { IncomingMessage } from 'http';

@Controller()
export class AppController {
  @Post()
  index(@Req() req: RawBodyRequest<IncomingMessage>) {
    return {
      raw: req.rawBody?.toString(),
    };
  }
}
