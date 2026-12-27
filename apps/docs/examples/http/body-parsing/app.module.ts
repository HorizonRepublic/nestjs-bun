import { Module } from '@nestjs/common';

import { CatsController } from './cats.controller.ts';
import { ImportsController } from './imports.controller.ts';
import { WebhooksController } from './webhooks.controller.ts';

@Module({ controllers: [CatsController, ImportsController, WebhooksController] })
export class AppModule {}
