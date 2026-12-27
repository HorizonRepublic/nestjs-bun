import { NestFactory } from '@nestjs/core';

import { RunningExample } from '../support/running-example.ts';
import { AppModule } from './app.module.ts';

describe('First steps', () => {
  it('answers from one file', async () => {
    await using app = await RunningExample.start('first-steps/main.ts');

    expect(await (await app.fetch('/cats/Tom')).json()).toEqual({
      name: 'Tom',
      breed: 'Maine Coon',
    });
  });

  it('runs on Express without the second argument', async () => {
    const app = await NestFactory.create(AppModule, { logger: false });

    expect(app.getHttpAdapter().constructor.name).toBe('ExpressAdapter');
    await app.close();
  });
});
