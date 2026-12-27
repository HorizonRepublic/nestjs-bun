import type {
  BunHttpRequest,
  BunHttpResponse,
  NextFunction,
} from '@nestjs-bun/platform';

export const countErrors = (
  error: Error,
  _request: BunHttpRequest,
  _response: BunHttpResponse,
  next: NextFunction,
): void => {
  console.log('middleware failed:', error.message);

  next(error);
};
