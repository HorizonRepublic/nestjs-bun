import session from 'express-session';

const { SESSION_SECRET } = process.env;

if (!SESSION_SECRET) {
  throw new TypeError('Set SESSION_SECRET to a long random text.');
}

export const readSession: ReturnType<typeof session> = session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { sameSite: 'lax', secure: 'auto' },
});
