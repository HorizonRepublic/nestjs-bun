/** A benchmark target exited or did not start answering requests in time. */
export class ServerNotListeningError extends Error {
  public override readonly name = 'ServerNotListeningError';

  public constructor(target: string, port: number, reason: string) {
    super(
      `Target "${target}" is not answering on port ${port}: ${reason}. Run its command by hand to see why.`,
    );
  }
}
