import session from 'express-session';

export const readSession: ReturnType<typeof session> = session({
  secret: process.env['SESSION_SECRET'] ?? '',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: 'auto', sameSite: 'lax' },
});
