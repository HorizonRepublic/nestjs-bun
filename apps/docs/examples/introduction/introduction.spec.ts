import { RunningExample } from '../support/running-example.ts';

describe('Introduction', () => {
  it('shows a start that works', async () => {
    await using app = await RunningExample.start('introduction/main.ts');

    expect((await app.fetch('/cats/Tom')).ok).toBeTrue();
  });
});
