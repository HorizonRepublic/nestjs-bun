// Copied from nestjs/nest v12.7.3, integration/nest-application/raw-body/src/node.controller.ts. MIT License, see LICENSE.
import { Controller, Post, type RawBodyRequest, Req } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';

@Controller()
export class NodeController {
  @Post()
  getRawBody(@Req() req: RawBodyRequest<NodeRequest>) {
    return {
      parsed: req.body,
      raw: req.rawBody!.toString(),
    };
  }
}
