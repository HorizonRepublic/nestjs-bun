import { MicroBench } from '../../micro-bench.ts';

MicroBench.add('add', () => {
  MicroBench.keep(1 + 1);
});

await MicroBench.emit();
