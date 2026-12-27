import type { Session, SessionData } from 'express-session';

import type { Owner } from './owner.ts';

declare module '@nestjs-bun/platform' {
  interface BunHttpRequest {
    owner?: Owner;
    session: Session & Partial<SessionData>;
    signedCookies: Record<string, string | false | undefined>;
  }
}

declare module 'express-session' {
  interface SessionData {
    visits: number;
  }
}
