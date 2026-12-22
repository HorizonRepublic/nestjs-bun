import { BunHttpRequest } from '../adapters/bun-http-request.ts';
import { QueryString } from '../adapters/utils/query.ts';
import type { RequestServer } from '../types/request.ts';

/** Requests as handlers get them, without a server behind them. */
export abstract class TestingRequest {
  private static readonly defaultUrl = 'http://localhost/';

  private static readonly server: RequestServer = {
    requestIP: () => ({ address: '10.0.0.7', family: 'IPv4', port: 5000 }),
    timeout: () => undefined,
    protocol: 'http',
  };

  public static create(
    url: string = TestingRequest.defaultUrl,
    headers: Record<string, string> = {},
    server: Partial<RequestServer> = {},
  ): BunHttpRequest {
    return TestingRequest.wrap(new Request(url, { headers }), server);
  }

  public static wrap(request: Request, server: Partial<RequestServer> = {}): BunHttpRequest {
    return new BunHttpRequest(
      request,
      { id: '1' },
      { ...TestingRequest.server, ...server },
      (query) => QueryString.parseRequestQuery(query),
    );
  }
}
