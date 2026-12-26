import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpStatus,
  Injectable,
  Module,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';

import {
  Column,
  DataSource,
  Entity,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Repository,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { TestApp } from './testing/test-app.ts';

interface NewAuthor {
  readonly name: string;
  readonly books: readonly string[];
}

// The columns have no type of their own: it comes from the metadata that Bun writes
@Entity()
class Author {
  @PrimaryGeneratedColumn()
  public id!: number;

  @Column({ unique: true })
  public name!: string;

  @Column({ default: true })
  public active!: boolean;

  @OneToMany(() => Book, (book) => book.author)
  public books!: Relation<Book>[];
}

@Entity()
class Book {
  @PrimaryGeneratedColumn()
  public id!: number;

  @Column()
  public title!: string;

  @ManyToOne(() => Author, (author) => author.books)
  public author!: Relation<Author>;
}

@Injectable()
class AuthorService {
  constructor(
    private readonly source: DataSource,
    @InjectRepository(Author) private readonly authors: Repository<Author>,
  ) {}

  public async find(id: number): Promise<Author> {
    return this.authors.findOneOrFail({ where: { id }, relations: { books: true } });
  }

  public async count(): Promise<number> {
    return this.authors.count();
  }

  public async create({ name, books }: NewAuthor): Promise<object> {
    return this.source.transaction(async (manager) => {
      const { id } = await manager.save(Author, { name });

      if (books.length === 0) throw new ConflictException('an author without books');

      await manager.save(
        Book,
        books.map((title) => ({ title, author: { id } })),
      );

      return { id };
    });
  }
}

@Controller('authors')
class AuthorController {
  constructor(private readonly authors: AuthorService) {}

  @Get('count')
  public async count(): Promise<object> {
    return { count: await this.authors.count() };
  }

  @Get(':id')
  public async show(@Param('id', ParseIntPipe) id: number): Promise<Author> {
    return this.authors.find(id);
  }

  @Post()
  public async create(@Body() author: NewAuthor): Promise<object> {
    return this.authors.create(author);
  }
}

@Module({
  imports: [
    TypeOrmModule.forRoot({ type: 'sqljs', entities: [Author, Book], synchronize: true }),
    TypeOrmModule.forFeature([Author]),
  ],
  controllers: [AuthorController],
  providers: [AuthorService],
})
class LibraryModule {}

describe.each(TestApp.adapters)('@nestjs/typeorm on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeEach(async () => {
    app = await TestApp.start(LibraryModule, createAdapter());
  });

  afterEach(async () => {
    await app.close();
  });

  it('saves entities, and answers with one and its relation', async () => {
    // When
    const created = await TestApp.post(app, '/authors', { name: 'Ann', books: ['First'] });
    const response = await TestApp.get(app, '/authors/1');

    // Then
    expect(await created.json()).toEqual({ id: 1 });

    expect(await response.json()).toEqual({
      id: 1,
      name: 'Ann',
      active: true,
      books: [{ id: 1, title: 'First' }],
    });
  });

  it('takes a transaction back when it fails', async () => {
    // When
    const refused = await TestApp.post(app, '/authors', { name: 'Ann', books: [] });

    // Then
    expect(refused.status).toBe(HttpStatus.CONFLICT);
    expect(await (await TestApp.get(app, '/authors/count')).json()).toEqual({ count: 0 });
  });

  it('closes its connection with the application', async () => {
    // Given
    const source = app.get(DataSource);
    const wasOpen = source.isInitialized;

    // When
    await app.close();

    // Then
    expect([wasOpen, source.isInitialized]).toEqual([true, false]);
  });
});
