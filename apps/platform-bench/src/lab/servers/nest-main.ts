import { BenchAdapters } from '../../bench-adapters.ts';
import { ListenAddressArgs } from '../../listen-address.ts';
import { LabApps } from './lab-apps.ts';
import { NestPlatforms } from './nest-platforms.ts';
import { NestServer } from './nest-server.ts';
import { ParentWatch } from './parent-watch.ts';

// Arguments: <platform> <application> <host> <port>; the catalog of targets writes them
const [, , platform = '', appName = ''] = process.argv;
const app = await LabApps.load(appName, NestPlatforms.read(platform));

ParentWatch.start();

await NestServer.start(
  app,
  await BenchAdapters.create(platform),
  ListenAddressArgs.read(process.argv),
);
