import { Logger } from '@nestjs/common';

import '../../support/any-node-port.ts';

// Refused bodies belong to the contract, and not to the output of the tests
Logger.overrideLogger(false);

await import('./main.ts');
