import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import type { INestApplication, OnModuleInit } from '@nestjs/common';

import {
  Entity,
  PrimaryKey,
  Property,
  ReflectMetadataProvider,
} from '@mikro-orm/decorators/legacy';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { EntityManager, MikroORM, SqliteDriver } from '@mikro-orm/sqlite';

import { Crowd } from './testing/crowd.ts';
import { TestApp } from './testing/test-app.ts';

const crowd = new Crowd();

@Entity()
class City {
  @PrimaryKey()
  public id!: number;

  @Property()
  public name!: string;
}

@Injectable()
class CityService implements OnModuleInit {
  constructor(
    private readonly orm: MikroORM,
    private readonly manager: EntityManager,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.orm.schema.create();
  }

  public async create(name: string): Promise<City> {
    const city = this.manager.create(City, { name });

    await this.manager.flush();

    return city;
  }

  public async find(id: number): Promise<City> {
    return this.manager.findOneOrFail(City, id);
  }

  /** Changes the entity in memory only, where another request must not see it. */
  public async rename(id: number, name: string): Promise<object> {
    const city = await this.find(id);
    const found = city.name;

    city.name = name;
    await crowd.gather();

    return { found, name: (await this.find(id)).name };
  }
}

@Controller('cities')
class CityController {
  constructor(private readonly cities: CityService) {}

  @Post()
  public async create(@Body('name') name: string): Promise<City> {
    return this.cities.create(name);
  }

  @Get(':id')
  public async show(@Param('id', ParseIntPipe) id: number): Promise<City> {
    return this.cities.find(id);
  }

  @Post(':id/draft')
  public async rename(
    @Param('id', ParseIntPipe) id: number,
    @Body('name') name: string,
  ): Promise<object> {
    return this.cities.rename(id, name);
  }
}

@Module({
  imports: [
    MikroOrmModule.forRoot({
      driver: SqliteDriver,
      dbName: ':memory:',
      entities: [City],
      metadataProvider: ReflectMetadataProvider,
    }),
  ],
  controllers: [CityController],
  providers: [CityService],
})
class CityModule {}

describe.each(TestApp.adapters)('@mikro-orm/nestjs on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeEach(async () => {
    app = await TestApp.start(CityModule, createAdapter());
    await TestApp.post(app, '/cities', { name: 'Kyiv' });
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers with an entity', async () => {
    expect(await (await TestApp.get(app, '/cities/1')).json()).toEqual({ id: 1, name: 'Kyiv' });
  });

  it('gives each of the requests at once entities of its own', async () => {
    // When
    const answers = await crowd.send(async (index) => {
      const response = await TestApp.post(app, '/cities/1/draft', { name: `city ${index}` });

      return response.json();
    });

    // Then
    expect(answers).toEqual(answers.map((_, index) => ({ found: 'Kyiv', name: `city ${index}` })));
  });

  it('closes its connection with the application', async () => {
    // Given
    const orm = app.get(MikroORM);
    const wasOpen = await orm.isConnected();

    // When
    await app.close();

    // Then
    expect([wasOpen, await orm.isConnected()]).toEqual([true, false]);
  });
});
