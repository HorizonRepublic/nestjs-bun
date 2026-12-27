import { join } from 'node:path';

import { Controller, Get, Param, Req, Res, UseGuards } from '@nestjs/common';

import type { BunHttpResponse } from '@nestjs-bun/platform';

import { SignedInGuard } from './signed-in.guard.ts';
import type { UserRequest } from './signed-in.guard.ts';

const documents = join(import.meta.dirname, 'documents');

// #region documents
@Controller('documents')
@UseGuards(SignedInGuard)
export class DocumentsController {
  @Get(':name')
  show(
    @Param('name') name: string,
    @Req() { user }: UserRequest,
    @Res() response: BunHttpResponse,
  ) {
    response.sendFile(name, {
      root: join(documents, user.id),
      headers: { 'Cache-Control': 'private, no-cache' },
    });
  }
}
// #endregion
