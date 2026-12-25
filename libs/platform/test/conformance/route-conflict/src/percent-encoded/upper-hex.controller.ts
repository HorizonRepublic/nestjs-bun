// Copied from nestjs/nest v12.7.6, integration/route-conflict/src/percent-encoded/upper-hex.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller('encoded')
export class UpperHexController {
  @Get('%2F')
  upperHex() {
    return { handler: 'upperHex' };
  }
}
