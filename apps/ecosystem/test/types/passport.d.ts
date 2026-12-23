// The package has no types; these are the parts the specs use
declare module 'passport' {
  type Done = (error: unknown, user?: unknown) => void;

  type Handler = (request: object, response: unknown, next: (error?: unknown) => void) => void;

  interface Passport {
    deserializeUser(find: (id: string, done: Done) => void): void;
    initialize(): Handler;
    session(): Handler;
  }

  const passport: Passport;

  export default passport;
}
