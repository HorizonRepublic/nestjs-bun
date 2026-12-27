import { Controller, Module, Sse } from '@nestjs/common';
import type { MessageEvent } from '@nestjs/common';

import { map, timer } from 'rxjs';
import type { Observable } from 'rxjs';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import { LabContent } from '../../content/lab-content.ts';

@Controller()
class EventController {
  @Sse('events')
  public events(): Observable<MessageEvent> {
    return timer(0, LabContent.eventIntervalMs).pipe(
      map((index) => ({ data: LabContent.buildEvent(index) })),
    );
  }
}

@Module({ controllers: [EventController] })
class EventModule {}

export const app: BenchApp = { module: EventModule };
