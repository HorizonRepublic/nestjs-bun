import { InvalidJsonBodyError } from '../../errors/invalid-json-body.error.ts';
import { HttpHeader } from './http-header.ts';
import { MediaType } from './media-type.ts';

/** JSON bodies of incoming requests. */
export abstract class JsonRequestBody {
  public static isPresent(request: Request): boolean {
    const contentType = request.headers.get(HttpHeader.contentType);

    return contentType?.startsWith(MediaType.json) === true;
  }

  /** Parses the body; malformed JSON becomes an InvalidJsonBodyError, which Nest answers with 400. */
  public static async read(request: Request): Promise<unknown> {
    try {
      return await request.json();
    } catch (error) {
      throw new InvalidJsonBodyError(error);
    }
  }
}
