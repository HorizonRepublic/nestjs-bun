import type { WorkerOrder, WorkerReply } from '../types/load.ts';
import type { LoadDriver } from './load-driver.ts';
import { LoadDrivers } from './load-drivers.ts';

// A process of its own, so that load takes no time from the runner and can be bound to cores
let driver: LoadDriver | undefined;

const carryOut = async (order: WorkerOrder): Promise<WorkerReply> => {
  if (order.type === 'open') {
    driver = LoadDrivers.create(order.job);
    await driver.open();

    return { type: 'opened' };
  }

  if (driver === undefined) return { type: 'failed', reason: 'nothing is open yet' };

  if (order.type === 'run') return { type: 'counts', counts: await driver.run(order.durationMs) };

  return { type: 'finished', problems: await driver.finish() };
};

process.on('message', (order: WorkerOrder) => {
  void carryOut(order)
    .catch((error: unknown): WorkerReply => ({ type: 'failed', reason: String(error) }))
    .then((reply) => process.send?.(reply));
});

process.on('disconnect', () => process.exit(0));
process.send?.({ type: 'ready' });
