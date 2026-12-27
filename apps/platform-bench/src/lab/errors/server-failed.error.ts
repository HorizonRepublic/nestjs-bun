/** A server ended or gave no answer in time. */
export class ServerFailedError extends Error {
  public override readonly name = 'ServerFailedError';

  public constructor(target: string, app: string, reason: string) {
    super(`"${target}" does not serve the application "${app}": ${reason}.`);
  }
}
