import { Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';

import { ReplaySubject, Subject } from 'rxjs';

@Injectable()
export class AdoptionsService implements OnModuleDestroy {
  readonly adopted = new Subject<{ name: string }>();
  readonly closing = new ReplaySubject<void>(1);

  onModuleDestroy() {
    this.closing.next();
  }
}
