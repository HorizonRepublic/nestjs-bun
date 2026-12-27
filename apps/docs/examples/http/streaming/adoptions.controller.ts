import { Controller, Param, Post, Sse } from '@nestjs/common';
import type { MessageEvent } from '@nestjs/common';

import { map } from 'rxjs';
import type { Observable } from 'rxjs';

import { AdoptionsService } from './adoptions.service.ts';

@Controller('adoptions')
export class AdoptionsController {
  constructor(private readonly adoptions: AdoptionsService) {}

  @Post(':name')
  adopt(@Param('name') name: string) {
    this.adoptions.adopted.next({ name });
  }

  @Sse('events')
  listen(): Observable<MessageEvent> {
    return this.adoptions.adopted.pipe(map((cat) => ({ data: cat })));
  }
}
