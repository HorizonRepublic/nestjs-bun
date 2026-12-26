// oxlint-disable-next-line no-restricted-imports -- libraries take its methods for our responses
import { OutgoingMessage } from 'node:http';

interface HeaderOwner {
  setHeader(name: string, value: string | string[]): unknown;
}

/**
 * Takes the headers that a library sets by `OutgoingMessage.prototype.setHeader.call(response)`, as
 * "cookies" does, and with it "cookie-session" and Koa's middleware: it takes a response that has
 * `set()` for one of Express.
 */
export abstract class NodeHeaders {
  // Where a message of node:http keeps them, by lower-case name
  private static readonly field: symbol | undefined = Object.getOwnPropertySymbols(
    new OutgoingMessage(),
  ).find(({ description }) => description === 'kOutHeaders');

  public static adopt(prototype: HeaderOwner): void {
    if (NodeHeaders.field === undefined) return;

    Object.defineProperty(prototype, NodeHeaders.field, {
      get(this: HeaderOwner): object {
        return NodeHeaders.passOn(this);
      },
    });
  }

  private static passOn(owner: HeaderOwner): object {
    // oxlint-disable-next-line no-restricted-globals -- any name may be set, once in a request at most
    return new Proxy(
      {},
      {
        set: (_target, _key, [name, value]: [string, string | string[]]): boolean => {
          owner.setHeader(name, value);

          return true;
        },
      },
    );
  }
}
