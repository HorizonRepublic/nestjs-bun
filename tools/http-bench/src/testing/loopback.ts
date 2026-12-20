/** Test servers on the loopback interface. */
export abstract class Loopback {
  public static readonly host = '127.0.0.1';

  /** A port that was free a moment ago: a probe server takes one and stops at once. */
  public static findFreePort(): number {
    const probe = Bun.serve({ hostname: Loopback.host, port: 0, fetch: () => new Response() });
    const port = probe.port ?? 0;

    void probe.stop(true);

    return port;
  }

  public static buildOrigin(port: number): string {
    return `http://${Loopback.host}:${port}`;
  }
}
