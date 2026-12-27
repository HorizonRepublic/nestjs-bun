import type { Server } from 'bun';

/** A small server for tests of the load side. */
export abstract class GreetingServer {
  public static readonly host = '127.0.0.1';
  public static readonly text = 'hello';

  /** `answer` gets the number of the request, from 1, and the port of its client. */
  public static start(
    answer: (count: number, clientPort: number | undefined) => Response | Promise<Response> = () =>
      new Response(GreetingServer.text),
  ): Server<undefined> {
    let count = 0;

    return Bun.serve({
      hostname: GreetingServer.host,
      port: 0,
      development: false,
      fetch: (request, server) => answer(++count, server.requestIP(request)?.port),
    });
  }
}
