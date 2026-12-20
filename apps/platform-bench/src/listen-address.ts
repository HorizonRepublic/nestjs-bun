import { InvalidBenchSettingError } from './errors/invalid-bench-setting.error.ts';
import type { ListenAddress } from './types/listen-address.ts';

/** The listen address bench.ts hands to each server as its last two command-line arguments. */
export abstract class ListenAddressArgs {
  private static readonly argumentCount = 2;

  public static format(address: ListenAddress): string[] {
    return [address.host, String(address.port)];
  }

  public static read(args: string[]): ListenAddress {
    const [host, portText] = args.slice(-ListenAddressArgs.argumentCount);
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
  }
}
