/** Keeps the cookies of one user and sends them back, as a browser does. */
export class TestBrowser {
  private readonly cookies = new Map<string, string>();

  constructor(private readonly origin: string) {}

  /** The cookies as the next request will send them. */
  public get cookie(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  /** Answers only when the body has ended, as an answer may wait for a store until then. */
  public async ask(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);

    if (this.cookies.size > 0) headers.set('cookie', this.cookie);

    const response = await fetch(this.origin + path, { redirect: 'manual', ...init, headers });

    for (const line of response.headers.getSetCookie()) this.keep(line);

    const body = await response.arrayBuffer();
    const isEmpty = body.byteLength === 0;

    return new Response(isEmpty ? null : body, response);
  }

  public async post(path: string, body: unknown = {}): Promise<Response> {
    return this.ask(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  private keep(line: string): void {
    const cookie = Bun.Cookie.parse(line);
    const [pair = ''] = line.split(';', 1);

    if (cookie.isExpired()) this.cookies.delete(cookie.name);
    else this.cookies.set(cookie.name, pair.slice(cookie.name.length + 1));
  }
}
