import { ListenAddressArgs } from '../../listen-address.ts';
import { BareApps } from './bare-apps.ts';
import { ParentWatch } from './parent-watch.ts';

// Arguments: <application> <host> <port>
ParentWatch.start();
await BareApps.start(process.argv[2] ?? '', ListenAddressArgs.read(process.argv));
