import { Module } from '@nestjs/common';

import { BenchController } from './bench.controller.ts';

@Module({ controllers: [BenchController] })
export class BenchModule {}
