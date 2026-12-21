import nestCorePackage from '@nestjs/core/package.json' with { type: 'json' };

import platformPackage from '../../../package.json' with { type: 'json' };

// Our router must parse paths exactly as Nest does, so it uses the release Nest pins
describe('the path-to-regexp dependency', () => {
  it('accepts the release @nestjs/core pins', () => {
    const nestRelease = nestCorePackage.dependencies['path-to-regexp'];
    const ourRange = platformPackage.dependencies['path-to-regexp'];

    expect(Bun.semver.satisfies(nestRelease, ourRange)).toBe(true);
  });
});
