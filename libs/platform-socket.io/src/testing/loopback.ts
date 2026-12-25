/** What tests need of the network. */
export abstract class Loopback {
  private static readonly finalText = 0x81;
  private static readonly masked = 0x80;

  // Below those the system gives to connections, which take a port before a test can open it
  private static readonly firstPort = 20_000;
  private static readonly portCount = 10_000;

  public static async findFreePort(): Promise<number> {
    const port = Loopback.firstPort + Math.floor(Math.random() * Loopback.portCount);

    try {
      await Bun.serve({ port, fetch: () => new Response() }).stop(true);

      return port;
    } catch {
      return Loopback.findFreePort();
    }
  }

  /** A short text frame of a client, masked with zeros. */
  public static maskText(text: string): Buffer {
    const head = [Loopback.finalText, Loopback.masked + text.length, 0, 0, 0, 0];

    return Buffer.concat([Buffer.from(head), Buffer.from(text)]);
  }
}
