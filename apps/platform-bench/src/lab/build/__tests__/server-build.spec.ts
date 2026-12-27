import { join } from 'node:path';

import { LabContent } from '../../content/lab-content.ts';
import { ServerBuild } from '../server-build.ts';

describe('ServerBuild.run', () => {
  it('makes a file for each kind of server, and the content next to them', async () => {
    // When
    await ServerBuild.run(false);

    // Then
    const names = ['nest-main.js', 'bare-main.js', 'hono-main.js', 'elysia-main.js'];

    const sizes = names.map((name) => Bun.file(join(ServerBuild.outputFolder, name)).size);
    const content = Bun.file(join(ServerBuild.outputFolder, LabContent.fileName));

    expect(Math.min(...sizes)).toBeGreaterThan(0);
    expect(content.size).toBe(LabContent.fileSize);
  }, 60_000);
});
