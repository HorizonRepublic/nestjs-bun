import { NestFactory } from '@nestjs/core';

import { BenchAdapters } from './bench-adapters.ts';
import type { BenchApp } from './ecosystem/types/bench-app.ts';
import { ListenAddressArgs } from './listen-address.ts';

// Arguments: <adapter> <package> <host> <port>; the runner has checked the name of the package
const [, , adapterName = '', packageName = ''] = process.argv;
const address = ListenAddressArgs.read(process.argv);
const { app: benchApp }: { app: BenchApp } = await import(`./ecosystem/${packageName}.app.ts`);

const app = await NestFactory.create(benchApp.module, await BenchAdapters.create(adapterName), {
  logger: ['error', 'warn'],
});

benchApp.configure?.(app);
await app.listen(address.port, address.host);

process.on('SIGTERM', () => {
  void app.close().then(() => process.exit(0));
});
