/** What the site says of itself, each in one place. */
export abstract class Site {
  public static readonly name = 'nestjs-bun';

  public static readonly summary =
    "Adapters that run NestJS applications on Bun's HTTP and WebSocket server.";

  // Decided when the site goes online; until then a name that belongs to nobody
  public static readonly url: string = process.env['DOCS_URL'] ?? 'https://nestjs-bun.example';

  public static readonly repository = 'https://github.com/HorizonRepublic/nestjs-bun';
  public static readonly folder = 'apps/docs/src/content/docs/';
}
