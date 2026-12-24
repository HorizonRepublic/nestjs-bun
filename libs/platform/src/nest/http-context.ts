import type { ExecutionContext } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/internal';

type HttpArguments = ReturnType<ExecutionContext['switchToHttp']>;

/** What guards and interceptors get of a request. */
export class HttpContext extends ExecutionContextHost {
  public override switchToHttp(): this & HttpArguments {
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
    Object.defineProperty(this, name, {
      value,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }
}
