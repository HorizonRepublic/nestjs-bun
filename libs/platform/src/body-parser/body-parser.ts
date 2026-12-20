import { HttpHeader } from '../adapters/utils/http-header.ts';
import { MediaType } from '../adapters/utils/media-type.ts';
import { InvalidJsonBodyError } from '../errors/invalid-json-body.error.ts';

/** Request body parsing; JSON only until the other parsers of platform-node are ported. */
export abstract class BodyParser {
  public static hasJsonBody(request: Request): boolean {
    const contentType = request.headers.get(HttpHeader.contentType);

    return contentType?.startsWith(MediaType.json) === true;
  }

  /** Parses the body; malformed JSON becomes an InvalidJsonBodyError, which Nest answers with 400. */
  public static async readJson(request: Request): Promise<unknown> {
    try {
      return await request.json();
    } catch (error) {
      throw new InvalidJsonBodyError(error);
    }
  }
}
