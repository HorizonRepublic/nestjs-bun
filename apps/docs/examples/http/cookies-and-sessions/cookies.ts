export type ParsedCookies = Record<string, string | undefined>;

declare module '@nestjs-bun/platform' {
  interface BunHttpRequest {
    cookies: ParsedCookies;
  }
}
