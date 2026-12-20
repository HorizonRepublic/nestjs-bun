/** Something already answers on the benchmark port and would be measured instead of the target. */
export class PortInUseError extends Error {
  public override readonly name = 'PortInUseError';

  public constructor(port: number) {
    super(`Port ${port} is already in use; stop whatever listens there before benchmarking.`);
  }
}
