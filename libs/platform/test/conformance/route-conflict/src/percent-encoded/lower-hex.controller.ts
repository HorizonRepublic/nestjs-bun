// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/percent-encoded/lower-hex.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller('encoded')
export class LowerHexController {
  @Get('%2f')
  lowerHex() {
    return { handler: 'lowerHex' };
  }
}
