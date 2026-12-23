// Copied from nestjs/nest v12.7.3, integration/query-method/src/query-method.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { QueryMethodController } from './query-method.controller';

@Module({ controllers: [QueryMethodController] })
export class QueryMethodModule {}
