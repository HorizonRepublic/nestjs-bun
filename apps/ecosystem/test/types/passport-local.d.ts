// The package has no types; Passport needs only the class
declare module 'passport-local' {
  export class Strategy {
    public readonly name: string;
  }
}
