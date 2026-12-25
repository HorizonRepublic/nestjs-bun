// Copied from nestjs/nest v12.7.6, integration/security/src/answer.middleware.ts. MIT License, see LICENSE.
import { Injectable, type NestMiddleware } from '@nestjs/common';

/**
 * Answers the request itself, as a proxy or a webhook receiver would.
 */
@Injectable()
export class AnswerMiddleware implements NestMiddleware {
  use(_req: unknown, res: { end(body: string): void }) {
    res.end('answered by middleware');
  }
}
