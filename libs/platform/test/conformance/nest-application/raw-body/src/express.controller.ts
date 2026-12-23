// Copied from nestjs/nest v12.7.3, integration/nest-application/raw-body/src/express.controller.ts. MIT License, see LICENSE.
import { Controller, Post, type RawBodyRequest, Req } from '@nestjs/common';
import { type Request } from 'express';

@Controller()
export class ExpressController {
  @Post()
  getRawBody(@Req() req: RawBodyRequest<Request>) {
    return {
      parsed: req.body,
      raw: req.rawBody!.toString(),
    };
  }
}
