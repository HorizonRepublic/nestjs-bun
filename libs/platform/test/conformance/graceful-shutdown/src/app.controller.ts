// Copied from nestjs/nest v12.7.6, integration/graceful-shutdown/src/app.controller.ts. MIT License, see LICENSE.
import {
  type BeforeApplicationShutdown,
  Controller,
  Get,
  type MessageEvent,
  Sse,
} from '@nestjs/common';
import { Observable, Subject } from 'rxjs';

@Controller()
export class AppController implements BeforeApplicationShutdown {
  private readonly events$ = new Subject<MessageEvent>();

  @Get('slow')
  async slow() {
    // Simulate work
    await new Promise(resolve => setTimeout(resolve, 500));
    return 'ok';
  }

  @Sse('events')
  events(): Observable<MessageEvent> {
    return this.events$;
  }

  beforeApplicationShutdown() {
    this.events$.complete();
  }
}
