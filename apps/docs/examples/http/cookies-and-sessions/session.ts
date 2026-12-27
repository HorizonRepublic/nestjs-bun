import type { Session, SessionData } from 'express-session';

declare module 'express-session' {
  interface SessionData {
    user: string;
  }
}

declare module '@nestjs-bun/platform' {
  interface BunHttpRequest {
    session: Session & Partial<SessionData>;
  }
}
