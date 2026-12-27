import { ExpressAdapter } from '@nestjs/platform-express';

import { BunAdapter } from '@nestjs-bun/platform';

import { RunningExample } from '../../support/running-example.ts';
import { Contract } from '../support/contract.ts';
import { serveOn } from '../support/serve-on.ts';
import { CatsController } from './overlap.controller.ts';

const folder = 'coming-to-bun/from-express';

describe('Coming to Bun / From Express', () => {
  it.each(['express/on-any-port.ts', 'main.ts'])(
    'keeps the contract with %s',
    async (main) => {
      await using app = await RunningExample.start(`${folder}/${main}`);

      const report = await Contract.run('./from-express/contract.ts', app.url);

      expect(report).toContain('4 pass');
      expect(report).toContain('0 fail');
    },
  );

  it('answers with the more specific of two routes, where Express takes the first', async () => {
    await using express = await serveOn(new ExpressAdapter(), CatsController);
    await using bun = await serveOn(new BunAdapter(), CatsController);

    expect((await express.fetch('/cats/export')).status).toBe(403);
    expect(await (await bun.fetch('/cats/export')).text()).toBe(
      'all cats, for everybody',
    );
  });
});
