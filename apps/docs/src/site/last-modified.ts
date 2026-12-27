import { spawnSync } from 'bun';

import { Site } from './site.ts';

/** When a page was last changed, by its last commit; a page that has none yet is of today. */
export abstract class LastModified {
  public static read(url: string): string {
    const page = new URL(url).pathname.replaceAll(/^\/|\/$/g, '') || 'index';
    const files = ['md', 'mdx'].map((extension) => `${Site.folder}${page}.${extension}`);
    const cwd = new URL('../../../../', import.meta.url).pathname;
    const { stdout } = spawnSync(['git', 'log', '-1', '--format=%cI', '--', ...files], { cwd });

    return stdout.toString().trim() || new Date().toISOString();
  }
}
