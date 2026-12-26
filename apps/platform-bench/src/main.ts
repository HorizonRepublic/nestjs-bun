import { NestFactory } from '@nestjs/core';

import { BenchAdapters } from './bench-adapters.ts';
import { BenchModule } from './bench.module.ts';
import { ListenAddressArgs } from './listen-address.ts';

// Arguments: <adapter> <host> <port>
const adapter = await BenchAdapters.create(process.argv[2] ?? '');
const address = ListenAddressArgs.read(process.argv);

const app = await NestFactory.create(BenchModule, adapter, {
  logger: ['error', 'warn'],
});

await app.listen(address.port, address.host);

process.on('SIGTERM', () => {
  void app.close().then(() => process.exit(0));
});
