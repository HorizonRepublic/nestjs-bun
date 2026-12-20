/** The benchmark server was started with an adapter name it does not know. */
export class UnknownAdapterError extends Error {
  public override readonly name = 'UnknownAdapterError';

  public constructor(adapterName: string, knownNames: string[]) {
    super(`Unknown adapter "${adapterName}"; use one of: ${knownNames.join(', ')}.`);
  }
}
