import platform from '../../../../libs/platform/package.json' with { type: 'json' };

/** What the texts name comes from the package, so that it is never out of date. */
export abstract class Versions {
  public static readonly bun: string = Versions.readFloor(platform.engines.bun);
  public static readonly nest: string = Versions.readFloor(
    platform.peerDependencies['@nestjs/core'],
  );

  /** The first major version of Nest that is not supported yet. */
  public static readonly nextNest = String(Number.parseInt(Versions.nest, 10) + 1);

  public static readonly appliesTo = `Applies to Bun ${Versions.bun} or newer and NestJS ${Versions.nest} or newer, but not ${Versions.nextNest}.`;

  private static readFloor(range: string): string {
    return range.replace(/^\D+/, '').replace(/\.0$/, '');
  }
}
