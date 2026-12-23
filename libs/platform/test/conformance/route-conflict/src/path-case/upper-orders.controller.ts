// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/path-case/upper-orders.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';

@Controller('Orders')
export class UpperOrdersController {
  @Get('pending')
  pending() {
    return { handler: 'pending' };
  }
}
