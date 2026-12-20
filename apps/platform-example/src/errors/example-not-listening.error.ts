/** The example server exited or printed no address. */
export class ExampleNotListeningError extends Error {
  public override readonly name = 'ExampleNotListeningError';

  public constructor(command: readonly string[]) {
    super(`"${command.join(' ')}" printed no address; run it by hand to see why it did not start.`);
  }
}
