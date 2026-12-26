// The package has no types; these are the parts the benchmark uses
declare module 'passport-jwt' {
  type Extractor = (request: object) => string | null;

  interface StrategyOptions {
    readonly jwtFromRequest: Extractor;
    readonly secretOrKey: string;
  }

  export class Strategy {
    public readonly name: string;

    public constructor(options: StrategyOptions);
  }

  export const ExtractJwt: { fromAuthHeaderAsBearerToken(): Extractor };
}
