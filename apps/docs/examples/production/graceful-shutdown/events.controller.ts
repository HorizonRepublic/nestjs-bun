import { Controller, Sse } from '@nestjs/common';
import type { MessageEvent, OnModuleDestroy } from '@nestjs/common';

import { ReplaySubject, interval, map, takeUntil } from 'rxjs';
import type { Observable } from 'rxjs';

@Controller('cats')
export class EventsController implements OnModuleDestroy {
  private readonly closing = new ReplaySubject<void>(1);

  @Sse('events')
  watch(): Observable<MessageEvent> {
    return interval(1000).pipe(
      map(() => ({ data: 'purr' })),
      takeUntil(this.closing),
    );
  }

  onModuleDestroy() {
    this.closing.next();
  }
}
