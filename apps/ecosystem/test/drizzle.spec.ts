import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpStatus,
  Injectable,
  Module,
  Post,
  Query,
} from '@nestjs/common';
import type { INestApplication, OnApplicationShutdown } from '@nestjs/common';

import { PGlite } from '@electric-sql/pglite';
import { ClsPluginTransactional, Transactional, TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterDrizzleOrm } from '@nestjs-cls/transactional-adapter-drizzle-orm';
import { sql } from 'drizzle-orm';
import { jsonb, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pglite';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import { ClsModule } from 'nestjs-cls';

import { Crowd } from './testing/crowd.ts';
import { TestApp } from './testing/test-app.ts';

type DatabaseAdapter = TransactionalAdapterDrizzleOrm<PgliteDatabase>;

interface NewNote {
  readonly title: string;
  readonly details?: object;
  readonly broken?: boolean;
}

const crowd = new Crowd();
const databaseToken = Symbol('database');

const isBroken = (index: number): boolean => index % 3 === 0;

const notes = pgTable('notes', {
  id: serial().primaryKey(),
  title: text().notNull(),
  details: jsonb().notNull(),
  createdAt: timestamp().notNull().defaultNow(),
});

@Injectable()
class DatabaseCloser implements OnApplicationShutdown {
  constructor(private readonly client: PGlite) {}

  public async onApplicationShutdown(): Promise<void> {
    await this.client.close();
  }
}

@Module({
  providers: [
    DatabaseCloser,
    {
      provide: PGlite,
      useFactory: async (): Promise<PGlite> => {
        const client = new PGlite();

        await client.exec(`
          create table notes (
            id serial primary key,
            title text not null,
            details jsonb not null,
            "createdAt" timestamp not null default now()
          )
        `);

        return client;
      },
    },
    {
      provide: databaseToken,
      inject: [PGlite],
      useFactory: (client: PGlite): PgliteDatabase => drizzle({ client }),
    },
  ],
  exports: [databaseToken],
})
class DatabaseModule {}

@Injectable()
class NoteRepository {
  constructor(private readonly host: TransactionHost<DatabaseAdapter>) {}

  public async add(title: string, details: object): Promise<(typeof notes.$inferSelect)[]> {
    return this.host.tx.insert(notes).values({ title, details }).returning();
  }

  public async findByAuthor(author: string): Promise<string[]> {
    const rows = await this.host.tx
      .select({ title: notes.title })
      .from(notes)
      .where(sql`${notes.details} ->> 'author' = ${author}`)
      .orderBy(notes.title);

    return rows.map(({ title }) => title);
  }
}

@Injectable()
class NoteService {
  constructor(private readonly repository: NoteRepository) {}

  @Transactional()
  public async create({ title, details = {}, broken }: NewNote): Promise<object> {
    const [note] = await this.repository.add(title, details);

    await this.repository.add(`copy of ${title}`, details);

    if (broken === true) throw new ConflictException();

    return { title: note?.title, isDate: note?.createdAt instanceof Date };
  }
}

@Controller('notes')
class NoteController {
  constructor(
    private readonly service: NoteService,
    private readonly repository: NoteRepository,
  ) {}

  @Post()
  public async create(@Body() note: NewNote): Promise<object> {
    await crowd.gather();

    return this.service.create(note);
  }

  @Get()
  public async list(@Query('author') author: string): Promise<string[]> {
    return this.repository.findByAuthor(author);
  }
}

@Module({
  imports: [
    DatabaseModule,
    ClsModule.forRoot({
      global: true,
      middleware: { mount: true },
      plugins: [
        new ClsPluginTransactional({
          imports: [DatabaseModule],
          adapter: new TransactionalAdapterDrizzleOrm({
            drizzleInstanceToken: databaseToken,
            defaultTxOptions: { isolationLevel: 'read committed' },
          }),
        }),
      ],
    }),
  ],
  controllers: [NoteController],
  providers: [NoteService, NoteRepository],
})
class NoteModule {}

describe.each(TestApp.adapters)(
  'drizzle-orm with @nestjs-cls/transactional on %s',
  (_name, createAdapter) => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await TestApp.start(NoteModule, createAdapter());
    });

    afterAll(async () => {
      await app.close();
    });

    it('stores an object as JSON that the database can look into', async () => {
      // When
      const created = await TestApp.post(app, '/notes', {
        title: 'first',
        details: { author: 'Ann' },
      });

      // Then
      expect(await created.json()).toEqual({ title: 'first', isDate: true });

      expect(await (await TestApp.get(app, '/notes?author=Ann')).json()).toEqual([
        'copy of first',
        'first',
      ]);
    });

    it('takes back the transactions that fail, and no other at the same time', async () => {
      // When
      const statuses = await crowd.send(async (index) => {
        const response = await TestApp.post(app, '/notes', {
          title: `note ${index}`,
          details: { author: 'crowd' },
          broken: isBroken(index),
        });

        return response.status;
      }, 30);

      // Then
      expect(statuses).toEqual(
        statuses.map((_, index) => (isBroken(index) ? HttpStatus.CONFLICT : HttpStatus.CREATED)),
      );

      const kept = statuses.flatMap((_, index) =>
        isBroken(index) ? [] : [`note ${index}`, `copy of note ${index}`],
      );

      expect(await (await TestApp.get(app, '/notes?author=crowd')).json()).toEqual(kept.toSorted());
    });

    it('closes the database with the application', async () => {
      // Given
      const client = app.get(PGlite, { strict: false });

      // When
      await app.close();

      // Then
      expect(client.closed).toBe(true);
    });
  },
);
