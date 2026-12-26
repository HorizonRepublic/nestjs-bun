/** Holds requests until all of them have come, so that they surely run at once. */
export class Meeting {
  private readonly isComplete: PromiseWithResolvers<void> = Promise.withResolvers<void>();

  constructor(private missing = 1) {}

  public join(): Promise<void> {
    this.missing -= 1;
    if (this.missing <= 0) this.isComplete.resolve();

    return this.isComplete.promise;
  }
}
