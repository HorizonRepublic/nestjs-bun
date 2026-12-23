/** What tests need of the network. */
export abstract class Loopback {
  private static readonly finalText = 0x81;
  private static readonly masked = 0x80;

  public static async findFreePort(): Promise<number> {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
    const { port = 0 } = server;

    await server.stop(true);

    return port;
  }

  /** A short text frame of a client, masked with zeros. */
  public static maskText(text: string): Buffer {
    const head = [Loopback.finalText, Loopback.masked + text.length, 0, 0, 0, 0];

    return Buffer.concat([Buffer.from(head), Buffer.from(text)]);
  }
}
