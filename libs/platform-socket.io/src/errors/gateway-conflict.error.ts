/** Two gateways ask one server for things it cannot both give. */
export class GatewayConflictError extends Error {
  public override readonly name = 'GatewayConflictError';
}
