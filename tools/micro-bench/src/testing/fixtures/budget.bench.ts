import { MicroBench } from '../../micro-bench.ts';

// The name carries the budget the bench process saw, so a test can read it back
MicroBench.add(`budget ${MicroBench.readBudgetMs()}`, () => {
  MicroBench.keep(1 + 1);
});

await MicroBench.emit();
