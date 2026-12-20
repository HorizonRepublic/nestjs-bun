import { Module } from '@nestjs/common';

import { ExampleController } from './example.controller.ts';

@Module({ controllers: [ExampleController] })
export class ExampleModule {}
