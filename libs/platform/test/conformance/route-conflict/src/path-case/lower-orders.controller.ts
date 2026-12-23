// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/path-case/lower-orders.controller.ts. MIT License, see LICENSE.
import { Controller, Get, Param } from '@nestjs/common';

@Controller('orders')
export class LowerOrdersController {
  @Get(':id')
  byId(@Param('id') id: string) {
    return { handler: 'byId', id };
  }
}
