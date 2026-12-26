/** Credentials that the load generator sends and the applications accept; made without their packages. */
export abstract class BenchCredentials {
  public static readonly secret = 'secret of the benchmark';
  public static readonly sessionId = 'bench';

  /** The cookie of `express-session` for the session that the application has stored. */
  public static createSessionCookie(): string {
    const { sessionId } = BenchCredentials;
    const signature = BenchCredentials.sign(sessionId).toString('base64').replace(/=+$/, '');

    return `connect.sid=${encodeURIComponent(`s:${sessionId}.${signature}`)}`;
  }

  /** A JSON Web Token signed with HS256 that does not expire. */
  public static createToken(): string {
    const parts = [{ alg: 'HS256', typ: 'JWT' }, { sub: 'ann' }];
    const content = parts.map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'));
    const signature = BenchCredentials.sign(content.join('.')).toString('base64url');

    return [...content, signature].join('.');
  }

  private static sign(text: string): Buffer {
    return new Bun.CryptoHasher('sha256', BenchCredentials.secret).update(text).digest();
  }
}
