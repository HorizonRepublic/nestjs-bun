import { join } from 'node:path';

interface PackageFile {
  readonly version: string;
  readonly devDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
}

const root = join(import.meta.dir, '..');

// By the range that refuses it, so that the next one is looked at again
const acceptedPeers: Readonly<Record<string, string>> = {
  // It asks for the one patch it was built with, which no caret range keeps
  'nestjs-trpc rxjs': '7.8.1',

  // It works with Nest 12 but does not say so yet
  'nestjs-zod @nestjs/common': '^10.0.0 || ^11.0.0',
  'nestjs-zod @nestjs/swagger': '^7.4.2 || ^8.0.0 || ^11.0.0',

  // It refuses only the lowest version that our packages allow
  '@nestjs/cache-manager rxjs': '^7.8.1',
};

const readPackage = async (folder: string): Promise<PackageFile | null> => {
  const manifest = Bun.file(join(folder, 'package.json'));

  if (!(await manifest.exists())) return null;

  const content: PackageFile = await manifest.json();

  return content;
};

const readInstalled = async (name: string): Promise<PackageFile | null> =>
  readPackage(join(root, 'node_modules', name));

// Tests may pass on a version that a package does not support yet, so passing says too little
describe('The installed versions', () => {
  it('are those that the packages next to them support', async () => {
    // Given
    const { devDependencies = {} } = (await readPackage(root)) ?? {};
    const names = Object.keys(devDependencies);

    const installed = new Map(
      await Promise.all(names.map(async (name) => [name, await readInstalled(name)] as const)),
    );

    // When
    const refused = names.flatMap((name) =>
      Object.entries(installed.get(name)?.peerDependencies ?? {}).flatMap(([peer, range]) => {
        const version = installed.get(peer)?.version;
        const isAccepted = acceptedPeers[`${name} ${peer}`] === range;

        return version === undefined || isAccepted || Bun.semver.satisfies(version, range)
          ? []
          : [`${name} needs ${peer} ${range}, not ${version}`];
      }),
    );

    // Then
    expect(names).toContain('graphql');
    expect([...installed.values()]).not.toContain(null);
    expect(refused).toEqual([]);
  });
});
