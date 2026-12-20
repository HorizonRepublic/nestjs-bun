/** Where the example listens; HOST and PORT override the defaults. */
export abstract class ExampleSettings {
  private static readonly defaultHost = '127.0.0.1';
  private static readonly defaultPort = 3000;

  public static readHost(): string {
    return process.env['HOST'] ?? ExampleSettings.defaultHost;
  }

  public static readPort(): number {
    const port = process.env['PORT'];

    return port === undefined ? ExampleSettings.defaultPort : Number(port);
  }
}
