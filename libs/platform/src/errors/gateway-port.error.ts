/**
 * The own port of a gateway could not be opened, so no client would reach it.
 *
 * @publicApi
 */
export class GatewayPortError extends Error {
  public override readonly name = 'GatewayPortError';

  public constructor(public readonly port: number) {
    super(
      `Port ${port} of a gateway could not be opened, mostly as it is taken; the log has the reason.`,
    );
  }
}
