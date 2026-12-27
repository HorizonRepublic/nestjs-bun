import { Injectable } from '@nestjs/common';
import type { OnApplicationShutdown } from '@nestjs/common';

import * as Sentry from '@sentry/nestjs';

@Injectable()
export class FlushTraces implements OnApplicationShutdown {
  async onApplicationShutdown() {
    await Sentry.close(2000);
  }
}
