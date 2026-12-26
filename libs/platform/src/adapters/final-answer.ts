import { HttpStatus, Logger } from '@nestjs/common';

import { NextSignal } from '../router/next-signal.ts';
import { RequestTarget } from '../router/request-target.ts';
import type { BunHttpRequest } from './bun-http-request.ts';
import { HttpErrors } from './utils/http-errors.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';
import { RedirectUrl } from './utils/redirect-url.ts';
import { Reply } from './utils/reply.ts';

/** Answers what everybody has passed on, down to the last filter, as NodeAdapter does. */
export abstract class FinalAnswer {
  private static readonly logger = new Logger(FinalAnswer.name);

  /** With an error its status, without one a 404. */
  public static send(request: BunHttpRequest, error?: unknown): void {
    const { res: response } = request;

    if (response.headersSent) {
      if (!response.writableEnded) response.destroy();
    } else if (NextSignal.isError(error)) {
      FinalAnswer.sendError(request, error);
    } else {
      FinalAnswer.sendNotFound(request);
    }
  }

  /** For the log: not its fields, as clients of other services keep tokens in them. */
  public static describe(error: unknown): unknown {
    return Object(error).stack ?? error;
  }

  private static sendError(request: BunHttpRequest, error: unknown): void {
    const { statusCode, status } = Object(error);

    // Some clients of other services give it as text
    const given = Number(statusCode ?? status);
    const code = HttpErrors.isStatus(given) ? given : HttpStatus.INTERNAL_SERVER_ERROR;

    if (code >= HttpErrors.lowestServerError) {
      FinalAnswer.logger.error(FinalAnswer.describe(error));
    }

    FinalAnswer.sendText(request, code, Reply.nameStatus(code));
  }

  /** Shows the path as it was sent. */
  public static sendNotFound(request: BunHttpRequest): void {
    const path = RequestTarget.cutQuery(request.requestedUrl);
    const text = `Cannot ${request.method} ${RedirectUrl.encode(path)}`;

    FinalAnswer.sendText(request, HttpStatus.NOT_FOUND, text);
  }

  // Lets no browser take it for a page
  private static sendText({ res: response }: BunHttpRequest, status: number, text: string): void {
    // Not status(), which middleware may have replaced
    response.statusCode = status;

    // Of the answer that failed
    response.removeHeader(HttpHeader.contentLength);

    // Not in a chain, as middleware may have replaced one of them
    response.setHeader(HttpHeader.contentType, MediaType.plainText);
    response.setHeader(HttpHeader.contentSecurityPolicy, "default-src 'none'");
    response.setHeader(HttpHeader.contentTypeOptions, 'nosniff');
    response.callReplacedEnd(text);
  }
}
