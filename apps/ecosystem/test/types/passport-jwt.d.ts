// The package has no types; these are the parts the specs use
declare module 'passport-jwt' {
  type Extractor = (request: object) => string | null;

  interface StrategyOptions {
    readonly jwtFromRequest: Extractor;
    readonly secretOrKey: string;
  }

  export class Strategy {
    public readonly name: string;

    constructor(options: StrategyOptions);
  }

  export const ExtractJwt: { fromAuthHeaderAsBearerToken(): Extractor };
}
