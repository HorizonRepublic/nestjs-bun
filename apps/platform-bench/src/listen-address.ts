import { InvalidBenchSettingError } from './errors/invalid-bench-setting.error.ts';
import type { ListenAddress } from './types/listen-address.ts';

/** Command-line arguments that hand a listen address to a benchmark server. */
export const formatListenAddress = (address: ListenAddress): string[] => [
  address.host,
  String(address.port),
];

/** Reads the address bench.ts handed over: the last two command-line arguments. */
export const readListenAddress = (args: string[]): ListenAddress => {
  const [host, portText] = args.slice(-2);
  const port = Number(portText);
  const isValid = host !== undefined && Number.isInteger(port) && port > 0;

  if (!isValid) {
    throw new InvalidBenchSettingError(
      'listen address',
      args.join(' '),
      '<host> <port> as the last two arguments',
    );
  }

  return { host, port };
};
