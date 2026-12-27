import { Database } from 'bun:sqlite';

import { Injectable, Logger } from '@nestjs/common';
import type { OnApplicationShutdown } from '@nestjs/common';

@Injectable()
export class CatsRepository implements OnApplicationShutdown {
  private readonly logger = new Logger(CatsRepository.name);
  private readonly database = new Database(':memory:');

  constructor() {
    this.database.run('CREATE TABLE naps (cat TEXT)');
  }

  saveNap(cat: string) {
    return this.database
      .query('INSERT INTO naps VALUES (?) RETURNING cat')
      .get(cat);
  }

  onApplicationShutdown() {
    this.database.close();
    this.logger.log('Database closed');
  }
}
