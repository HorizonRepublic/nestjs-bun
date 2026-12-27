import { createHmac, timingSafeEqual } from 'node:crypto';

import {
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

const { WEBHOOK_SECRET: secret } = process.env;

if (!secret) {
  throw new TypeError('Set WEBHOOK_SECRET to the secret of your partner.');
}

const isSigned = (body: Buffer, signature: string): boolean => {
  const expected = createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(signature, 'hex');

  return given.length === expected.length && timingSafeEqual(given, expected);
};

@Controller('webhooks')
export class WebhooksController {
  @Post('adoptions')
  @HttpCode(204)
  receive(
    @Req() { rawBody }: BunHttpRequest,
    @Headers('x-signature') signature = '',
  ) {
    if (rawBody === undefined || !isSigned(rawBody, signature)) {
      throw new UnauthorizedException();
    }
  }
}
