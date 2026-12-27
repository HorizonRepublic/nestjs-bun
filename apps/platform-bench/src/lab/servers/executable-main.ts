import { BunAdapter } from '@nestjs-bun/platform';

import { ListenAddressArgs } from '../../listen-address.ts';
import { app } from './apps/core.app.ts';
import { NestServer } from './nest-server.ts';
import { ParentWatch } from './parent-watch.ts';

// Only what this one application needs, as anybody would compile it
ParentWatch.start();
await NestServer.start(app, new BunAdapter(), ListenAddressArgs.read(process.argv));
