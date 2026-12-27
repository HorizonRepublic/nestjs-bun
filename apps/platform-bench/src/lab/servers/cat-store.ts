import { DatabaseSync } from 'node:sqlite';
import type { StatementSync } from 'node:sqlite';

import { LabContent } from '../content/lab-content.ts';

/** Rows in a database of SQLite in memory, through the one interface that Bun and Node.js share. */
export class CatStore {
  private readonly selectById: StatementSync;

  public constructor() {
    const database = new DatabaseSync(':memory:');

    database.exec('create table cats (id integer primary key, name text, breed text, age integer)');
    CatStore.addRows(database);
    this.selectById = database.prepare('select id, name, breed, age from cats where id = ?');
  }

  public find(id: number): object | undefined {
    return this.selectById.get(id);
  }

  private static addRows(database: DatabaseSync): void {
    const insert = database.prepare('insert into cats values (?, ?, ?, ?)');

    database.exec('begin');

    for (let id = 0; id < LabContent.storedCats; id++) {
      const { name, breed, age } = LabContent.buildCat(id);

      insert.run(id, name, breed, age);
    }

    database.exec('commit');
  }
}
