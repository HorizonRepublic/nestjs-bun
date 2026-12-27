/**
 * Ends a server together with the process that started it.
 *
 * Why: a runner that is killed cannot clean up, but the system closes its end of the pipe.
 */
export abstract class ParentWatch {
  public static start(): void {
    process.stdin.on('end', () => process.exit(0));
    process.stdin.resume();
  }
}
