import { PortBudget } from '../port-budget.ts';

describe('PortBudget', () => {
  let time: number;

  const givenBudget = (limit: number): PortBudget =>
    new PortBudget(
      limit,
      async (ms) => {
        time += ms;

        return Promise.resolve();
      },
      () => time,
    );

  beforeEach(() => {
    time = 0;
  });

  it('waits only while too many ports are held', async () => {
    // Given
    const sut = givenBudget(100);

    sut.release(60);
    time = 1000;
    sut.release(30);

    // When / Then
    await sut.reserve(10);
    expect(time).toBe(1000);

    await sut.reserve(50);
    expect(time).toBe(31_000);

    await sut.reserve(500);
    expect(time).toBe(32_000);
  });

  it('never waits without a limit', async () => {
    // Given
    const sut = givenBudget(Number.POSITIVE_INFINITY);

    sut.release(1_000_000);

    // When
    await sut.reserve(1_000_000);

    // Then
    expect(time).toBe(0);
  });
});
