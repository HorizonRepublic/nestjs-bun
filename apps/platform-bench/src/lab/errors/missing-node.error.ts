/** A target on Node.js was asked for where there is no Node.js. */
export class MissingNodeError extends Error {
  public override readonly name = 'MissingNodeError';

  public constructor(target: string) {
    super(`"${target}" needs Node.js; install it, or set BENCH_NODE to the path of its binary.`);
  }
}
