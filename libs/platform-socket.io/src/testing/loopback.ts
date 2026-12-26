/** What tests need of the network. */
export abstract class Loopback {
  private static readonly finalText = 0x81;
  private static readonly finalPing = 0x89;
  private static readonly finalPong = 0x8a;
  private static readonly masked = 0x80;

  // The server asks with a UUID
  private static readonly probeLength = 36;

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
    return Loopback.mask(Loopback.finalText, Buffer.from(text));
  }

  public static maskPong(payload: Buffer): Buffer {
    return Loopback.mask(Loopback.finalPong, payload);
  }

  /** What the ping at the end of some bytes carries; null without one. */
  public static readPing(data: Buffer): Buffer | null {
    const ping = Buffer.from([Loopback.finalPing, Loopback.probeLength]);
    const start = data.lastIndexOf(ping);
    const isLast = start !== -1 && start + ping.length + Loopback.probeLength === data.length;

    return isLast ? data.subarray(start + ping.length) : null;
  }

  private static mask(kind: number, payload: Buffer): Buffer {
    const head = [kind, Loopback.masked + payload.length, 0, 0, 0, 0];

    return Buffer.concat([Buffer.from(head), payload]);
  }
}
