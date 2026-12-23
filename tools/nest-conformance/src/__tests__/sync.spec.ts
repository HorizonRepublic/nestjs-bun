import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ConformanceConfig } from '../config.ts';
import { UnsafeUpstreamPathError } from '../errors/unsafe-upstream-path.error.ts';
import { UpstreamFetchError } from '../errors/upstream-fetch.error.ts';
import { SuiteSync } from '../sync.ts';
import type { Fetcher, SyncPlan } from '../types/sync.ts';

const tag = 'v1.2.3';
const { apiOrigin, rawOrigin, repository } = ConformanceConfig.upstream;
const treeUrl = `${apiOrigin}/repos/${repository}/git/trees/${tag}?recursive=1`;
const rawUrl = (path: string): string => `${rawOrigin}/${repository}/${tag}/${path}`;

interface UpstreamFixture {
  files: Record<string, string>;
  treeStatus?: number;
  truncated?: boolean;
  missingFile?: string;
}

const givenUpstream = (fixture: UpstreamFixture): Fetcher & { requests: RequestInit[] } => {
  const requests: RequestInit[] = [];
  const tree = Object.keys(fixture.files).map((path) => ({ path, type: 'blob' }));

  const fetcher = (url: string, init: RequestInit = {}): Promise<Response> => {
    requests.push(init);

    if (url === treeUrl) {
      const body = JSON.stringify({ tree, truncated: fixture.truncated ?? false });

      return Promise.resolve(new Response(body, { status: fixture.treeStatus ?? 200 }));
    }

    const path = url.slice(rawUrl('').length);
    const content = path === 'LICENSE' ? 'MIT' : fixture.files[path];
    const isMissing = content === undefined || path === fixture.missingFile;

    return Promise.resolve(
      isMissing ? new Response('404: Not Found', { status: 404 }) : new Response(content),
    );
  };

  return Object.assign(fetcher, { requests });
};

const suiteFiles = {
  'integration/http-adapters/e2e/a.spec.ts': 'export {};\n',
  'integration/http-adapters/src/views/index.tpl': '<p></p>',
  'integration/other/ignored.ts': 'export {};\n',
};

describe('SuiteSync.run', () => {
  let outputDirectory: string;
  let plan: SyncPlan;

  beforeEach(async () => {
    const root = await mkdtemp(join(tmpdir(), 'conformance-'));

    outputDirectory = join(root, 'conformance');
    plan = { tag, folders: ['integration/http-adapters'], outputDirectory };
    await Bun.write(join(outputDirectory, 'old.spec.ts'), 'previous copy');
  });

  afterEach(async () => {
    await rm(join(outputDirectory, '..'), { recursive: true, force: true });
  });

  it('replaces the folder with the planned files, the license and a manifest', async () => {
    // When
    const manifest = await SuiteSync.run(plan, givenUpstream({ files: suiteFiles }));

    // Then
    const copied = await readdir(outputDirectory, { recursive: true });

    expect(copied.toSorted()).toEqual([
      'LICENSE',
      'Readme.md',
      'http-adapters',
      'http-adapters/e2e',
      'http-adapters/e2e/a.spec.ts',
      'http-adapters/src',
      'http-adapters/src/views',
      'http-adapters/src/views/index.tpl',
      'manifest.json',
    ]);

    expect(Object.keys(manifest.files)).toEqual([
      'integration/http-adapters/e2e/a.spec.ts',
      'integration/http-adapters/src/views/index.tpl',
    ]);
  });

  it('leaves out the files the plan skips', async () => {
    // Given
    const upstream = givenUpstream({
      files: { ...suiteFiles, 'integration/http-adapters/e2e/fastify.spec.ts': 'export {};\n' },
    });

    // When
    const manifest = await SuiteSync.run({ ...plan, skipped: /fastify/ }, upstream);

    // Then
    expect(Object.keys(manifest.files)).toEqual([
      'integration/http-adapters/e2e/a.spec.ts',
      'integration/http-adapters/src/views/index.tpl',
    ]);
  });

  it('sends GITHUB_TOKEN to the GitHub API when it is set', async () => {
    // Given
    const upstream = givenUpstream({ files: suiteFiles });

    process.env['GITHUB_TOKEN'] = 'test-token';

    // When
    await SuiteSync.run(plan, upstream);
    delete process.env['GITHUB_TOKEN'];

    // Then
    expect(upstream.requests[0]?.headers).toMatchObject({ authorization: 'Bearer test-token' });
  });

  it.each([
    ['GitHub answers the tree request with an error', { files: suiteFiles, treeStatus: 403 }],
    ['GitHub truncates the tree', { files: suiteFiles, truncated: true }],
    ['none of the planned folders exist', { files: { 'integration/other/x.ts': '' } }],
    [
      'a file cannot be downloaded',
      { files: suiteFiles, missingFile: 'integration/http-adapters/e2e/a.spec.ts' },
    ],
  ])('keeps the previous copy and fails when %s', async (_case, fixture: UpstreamFixture) => {
    // When
    const sync = SuiteSync.run(plan, givenUpstream(fixture));

    // Then
    await expect(sync).rejects.toThrow(UpstreamFetchError);
    expect(await Bun.file(join(outputDirectory, 'old.spec.ts')).text()).toBe('previous copy');
  });

  it('refuses an upstream path that leaves the output folder', async () => {
    // Given
    const upstream = givenUpstream({ files: { 'integration/http-adapters/../../evil.ts': '' } });

    // When
    const sync = SuiteSync.run(plan, upstream);

    // Then
    await expect(sync).rejects.toThrow(UnsafeUpstreamPathError);
    expect(await Bun.file(join(outputDirectory, 'old.spec.ts')).text()).toBe('previous copy');
  });
});
