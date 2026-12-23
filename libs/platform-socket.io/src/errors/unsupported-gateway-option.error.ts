/** A gateway sets an option that would do nothing here. */
export class UnsupportedGatewayOptionError extends Error {
  public override readonly name = 'UnsupportedGatewayOptionError';

  public constructor(option: string, hint: string) {
    super(`The gateway option "${option}" is not supported by BunIoAdapter; ${hint}.`);
  }
}
