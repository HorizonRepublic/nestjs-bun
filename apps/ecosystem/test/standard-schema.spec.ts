import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Module,
  Param,
  Post,
  SerializeOptions,
  StandardSchemaSerializerInterceptor,
  StandardSchemaValidationPipe,
  UseInterceptors,
} from '@nestjs/common';
import type { INestApplication, Type } from '@nestjs/common';

import { type } from 'arktype';
import * as v from 'valibot';

import { TestApp } from './testing/test-app.ts';

interface Person {
  readonly name: string;
  readonly born: Date;
}

const arktype = {
  id: type('string.integer.parse'),
  person: type({ name: 'string >= 2', born: 'string.date.iso.parse' }),
  shown: type({ '+': 'delete', name: 'string' }),
};

const valibot = {
  id: v.pipe(v.string(), v.digits(), v.transform(Number)),
  person: v.object({
    name: v.pipe(v.string(), v.minLength(2)),
    born: v.pipe(
      v.string(),
      v.isoTimestamp(),
      v.transform((text) => new Date(text)),
    ),
  }),
  shown: v.object({ name: v.string() }),
};

const createModule = ({ id, person, shown }: typeof arktype | typeof valibot): Type => {
  @Controller('people')
  class PersonController {
    @Get(':id')
    @UseInterceptors(StandardSchemaSerializerInterceptor)
    @SerializeOptions({ schema: shown })
    public show(@Param('id', { schema: id }) number: unknown): object {
      return { name: `${typeof number} ${String(number)}`, password: 'secret' };
    }

    @Post()
    public create(@Body({ schema: person }) { name, born }: Person): object {
      return { name, year: born.getUTCFullYear() };
    }
  }

  @Module({ controllers: [PersonController] })
  class PersonModule {}

  return PersonModule;
};

const libraries = [
  ['arktype', arktype],
  ['valibot', valibot],
] as const;

describe.each(TestApp.adapters)('Standard Schema on %s', (_name, createAdapter) => {
  describe.each(libraries)('with %s', (_library, schemas) => {
    let app: INestApplication;

    beforeAll(async () => {
      app = await TestApp.start(createModule(schemas), createAdapter(), (created) => {
        created.useGlobalPipes(new StandardSchemaValidationPipe());
      });
    });

    afterAll(async () => {
      await app.close();
    });

    it('converts a body', async () => {
      // When
      const response = await TestApp.post(app, '/people', {
        name: 'Ann',
        born: '2000-01-02T03:04:05.000Z',
      });

      // Then
      expect(response.status).toBe(HttpStatus.CREATED);
      expect(await response.json()).toEqual({ name: 'Ann', year: 2000 });
    });

    it('converts a parameter, and shows only the fields of the schema', async () => {
      expect(await (await TestApp.get(app, '/people/7')).json()).toEqual({ name: 'number 7' });
    });

    it('refuses a wrong body and a wrong parameter', async () => {
      // When
      const answers = [
        await TestApp.post(app, '/people', { name: 'A', born: 'never' }),
        await TestApp.post(app, '/people', undefined),
        await TestApp.get(app, '/people/seven'),
      ];

      // Then
      expect(answers.map(({ status }) => status)).toEqual([
        HttpStatus.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
      ]);
    });
  });
});
