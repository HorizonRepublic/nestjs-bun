import { Controller, Sse } from '@nestjs/common';
import type { MessageEvent } from '@nestjs/common';

import { interval, map, merge, takeUntil } from 'rxjs';
import type { Observable } from 'rxjs';

import { AdoptionsService } from './adoptions.service.ts';

@Controller('adoptions')
export class AdoptionsController {
  constructor(private readonly adoptions: AdoptionsService) {}

  // #region listen
  @Sse('events')
  listen(): Observable<MessageEvent> {
    const events = this.adoptions.adopted.pipe(map((cat) => ({ data: cat })));
    const pings = interval(15_000).pipe(map(() => ({ comment: 'ping' })));

    return merge(events, pings).pipe(takeUntil(this.adoptions.closing));
  }
  // #endregion
}
