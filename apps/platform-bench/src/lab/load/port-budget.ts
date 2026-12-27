/** Ports that went out of use at one moment. */
interface UsedPorts {
  readonly count: number;
  readonly freeAt: number;
}

/**
 * Waits until the machine of the load has enough ports for the next connections.
 *
 * Why: a closed connection keeps its port for a while. Linux counts that for each server apart,
 * and every server here has a port of its own; macOS has about 16,000 for all programs together,
 * which two scenarios with 10,000 clients would take from everybody.
 */
export class PortBudget {
  private static readonly heldMs = 31_000;
  private static readonly shared = 12_000;

  private used: UsedPorts[] = [];

  public constructor(
    private readonly limit: number,
    private readonly sleep: (ms: number) => Promise<void> = Bun.sleep,
    private readonly now: () => number = () => performance.now(),
  ) {}

  public static forThisSystem(): PortBudget {
    return new PortBudget(
      process.platform === 'linux' ? Number.POSITIVE_INFINITY : PortBudget.shared,
    );
  }

  /** Waits for `count` ports; more than there are at all wait for an empty machine. */
  public async reserve(count: number): Promise<void> {
    let [oldest] = this.dropFree();

    while (oldest !== undefined && this.countUsed() + count > this.limit) {
      // oxlint-disable-next-line no-await-in-loop -- until enough of them are free
      await this.sleep(oldest.freeAt - this.now());
      [oldest] = this.dropFree();
    }
  }

  /** Tells that so many connections have just been closed. */
  public release(count: number): void {
    this.used.push({ count, freeAt: this.now() + PortBudget.heldMs });
  }

  private dropFree(): UsedPorts[] {
    const now = this.now();

    this.used = this.used.filter(({ freeAt }) => freeAt > now);

    return this.used;
  }

  private countUsed(): number {
    return this.used.reduce((sum, { count }) => sum + count, 0);
  }
}
