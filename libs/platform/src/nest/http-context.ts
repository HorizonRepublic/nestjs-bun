import type { ExecutionContext } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/internal';

type HttpArguments = ReturnType<ExecutionContext['switchToHttp']>;

/** What guards and interceptors get of a request. */
export class HttpContext extends ExecutionContextHost {
  private static readonly replaceable = ['getRequest', 'getResponse', 'getNext'];
  private isReplaced = false;

  public override switchToHttp(): this & HttpArguments {
    if (this.isReplaced) this.restore();

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the getters below are its methods
    return this as this & HttpArguments;
  }

  // Getters, as some code takes the methods off the object
  public get getRequest(): () => unknown {
    return () => this.getArgByIndex(0);
  }

  public set getRequest(value: () => unknown) {
    this.replace('getRequest', value);
  }

  public get getResponse(): () => unknown {
    return () => this.getArgByIndex(1);
  }

  public set getResponse(value: () => unknown) {
    this.replace('getResponse', value);
  }

  public get getNext(): () => unknown {
    return () => this.getArgByIndex(2);
  }

  public set getNext(value: () => unknown) {
    this.replace('getNext', value);
  }

  // Some guards put their own in its place
  private replace(name: string, value: () => unknown): void {
    this.isReplaced = true;

    Object.defineProperty(this, name, {
      value,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }

  // What one guard put in place is gone once the next one asks, as in Nest
  private restore(): void {
    this.isReplaced = false;

    for (const name of HttpContext.replaceable) Reflect.deleteProperty(this, name);
  }
}
