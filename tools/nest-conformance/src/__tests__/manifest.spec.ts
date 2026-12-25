import { SuiteManifest } from '../manifest.ts';

describe('SuiteManifest.build', () => {
  it('records the tag and the SHA-256 of every file, sorted by upstream path', () => {
    // Given
    const files = [
      { path: 'integration/b.ts', content: 'b' },
      { path: 'integration/a.ts', content: 'a' },
    ];

    // When
    const manifest = SuiteManifest.build('v1.2.3', files);

    // Then
    expect(manifest).toEqual({
      tag: 'v1.2.3',
      files: {
        'integration/a.ts': 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb',
        'integration/b.ts': '3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d',
      },
    });

    expect(Object.keys(manifest.files)).toEqual(['integration/a.ts', 'integration/b.ts']);
  });
});

describe('SuiteManifest.listSpecs', () => {
  it('lists the spec files by their path in the copy', () => {
    // Given
    const files = { 'integration/cors/e2e/a.spec.ts': '', 'integration/cors/src/a.ts': '' };

    // When / Then
    expect(SuiteManifest.listSpecs({ tag: 'v1.2.3', files })).toEqual(['cors/e2e/a.spec.ts']);
  });
});

describe('SuiteManifest.describeAge', () => {
  const manifest = { tag: 'v1.2.3', files: {} };

  it('accepts the suite of the installed release', () => {
    expect(SuiteManifest.describeAge(manifest, 'v1.2.3')).toEqual([]);
  });

  it.each(['v1.2.4', 'v1.2.2'])(
    'names both releases and the commands when %s is installed',
    (tag) => {
      // When
      const report = SuiteManifest.describeAge(manifest, tag).join('\n');

      // Then
      expect(report).toContain('v1.2.3');
      expect(report).toContain(tag);
      expect(report).toContain('bun install');
      expect(report).toContain('nest-conformance:sync');
      expect(report).toContain('nest-conformance:baseline:update');
    },
  );
});
