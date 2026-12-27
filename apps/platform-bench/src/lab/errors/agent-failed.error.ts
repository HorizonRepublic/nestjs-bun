/** The agent on the machine of the servers did not do what it was asked. */
export class AgentFailedError extends Error {
  public override readonly name = 'AgentFailedError';

  public constructor(order: string, status: number, reason: string) {
    super(`The agent answered "${order}" with ${status}: ${reason}`);
  }
}
