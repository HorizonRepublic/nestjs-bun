/*!
 * QueryString.parse ports the parsing algorithm of fast-querystring 1.1.2
 * (https://github.com/anonrig/fast-querystring), which carries this notice:
 *
 * Copyright (c) 2022 Yagiz Nizipli
 *
 * Permission is hereby granted, free of charge, to any
 * person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the
 * Software without restriction, including without
 * limitation the rights to use, copy, modify, merge,
 * publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software
 * is furnished to do so, subject to the following
 * conditions:
 *
 * The above copyright notice and this permission notice
 * shall be included in all copies or substantial portions
 * of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
 * ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
 * TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
 * PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
 * SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
 * CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
 * OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
 * IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
 * DEALINGS IN THE SOFTWARE.
 */

// oxlint-disable complexity, max-depth -- the scan stays in one function: a helper per pair costs a call
import type { ParsedQuery } from '../../types/query.ts';

/** Query strings parsed as NodeAdapter does by default: flat, without a prototype. */
export abstract class QueryString {
  // indexOf wins on long pairs, charCodeAt on short ones; long input + long first pair
  private static readonly longInput = 128;
  private static readonly longPair = 16;

  // Throws where decodeURIComponent throws; keeps a leading BOM as decodeURIComponent does
  private static readonly fatalDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  // Scratch space for decodeBytes, shared by all calls; longer values decode natively
  private static readonly bytes = new Uint8Array(2048);

  /** req.query of a request: a plain {} without a query, as NodeAdapter gives, else parse(). */
  public static parseRequestQuery(query: string): Record<string, unknown> {
    return query.length === 0 ? {} : QueryString.parse(query);
  }

  /** Parses "a=1&a=2&b" into { a: ['1', '2'], b: '' } as fast-querystring does. */
  public static parse(input: string): ParsedQuery {
    const length = input.length;

    if (length >= QueryString.longInput) {
      const firstEnd = input.indexOf('&');

      if (firstEnd === -1 || firstEnd > QueryString.longPair) {
        return QueryString.parseLong(input);
      }
    }

    // charCodeAt loops: the key up to "=" or "&", then the value up to "&"
    const result: ParsedQuery = Object.create(null);
    let start = 0;

    while (start < length) {
      let index = start;
      let code = 0;
      let keyHasPercent = false;
      let keyHasPlus = false;

      for (; index < length; index++) {
        code = input.charCodeAt(index);

        if (code === 61 || code === 38) break;
        if (code === 37) keyHasPercent = true;
        else if (code === 43) keyHasPlus = true;
      }

      if (index < length && code === 61) {
        const equalsAt = index;
        let valueHasPercent = false;
        let valueHasPlus = false;

        // A second "=" is plain text of the value
        for (index++; index < length; index++) {
          code = input.charCodeAt(index);

          if (code === 38) break;
          if (code === 37) valueHasPercent = true;
          else if (code === 43) valueHasPlus = true;
        }

        let key = input.slice(start, equalsAt);
        let value = input.slice(equalsAt + 1, index);

        // decode() holds a try block: call it only when there is work
        if (keyHasPercent || keyHasPlus) key = QueryString.decode(key, keyHasPercent, keyHasPlus);

        if (valueHasPercent || valueHasPlus) {
          value = QueryString.decode(value, valueHasPercent, valueHasPlus);
        }

        QueryString.add(result, key, value);
      } else if (index > start) {
        let key = input.slice(start, index);

        if (keyHasPercent || keyHasPlus) key = QueryString.decode(key, keyHasPercent, keyHasPlus);

        QueryString.add(result, key, '');
      }

      start = index + 1;
    }

    return result;
  }

  // Native indexOf for "&" and "=", and forward-only cursors for "%" and "+"
  private static parseLong(input: string): ParsedQuery {
    const result: ParsedQuery = Object.create(null);
    const length = input.length;
    let equalsAt = -1;
    let percentAt = QueryString.find(input, '%', 0);
    let plusAt = QueryString.find(input, '+', 0);
    let start = 0;

    while (start < length) {
      const end = QueryString.find(input, '&', start);

      if (equalsAt < start) equalsAt = QueryString.find(input, '=', start);

      const hasValue = equalsAt < end;
      const keyEnd = hasValue ? equalsAt : end;

      if (hasValue || keyEnd > start) {
        if (percentAt < start) percentAt = QueryString.find(input, '%', start);
        if (plusAt < start) plusAt = QueryString.find(input, '+', start);

        let key = input.slice(start, keyEnd);

        if (percentAt < keyEnd || plusAt < keyEnd) {
          key = QueryString.decode(key, percentAt < keyEnd, plusAt < keyEnd);
        }

        let value = '';

        if (hasValue) {
          if (percentAt < equalsAt) percentAt = QueryString.find(input, '%', equalsAt);
          if (plusAt < equalsAt) plusAt = QueryString.find(input, '+', equalsAt);
          value = input.slice(equalsAt + 1, end);

          if (percentAt < end || plusAt < end) {
            value = QueryString.decode(value, percentAt < end, plusAt < end);
          }
        }

        QueryString.add(result, key, value);
      }

      start = end + 1;
    }

    return result;
  }

  // indexOf with the end of the text instead of -1, so positions compare directly
  private static find(input: string, text: string, from: number): number {
    const at = input.indexOf(text, from);

    return at === -1 ? input.length : at;
  }

  private static add(result: ParsedQuery, key: string, value: string): void {
    const existing = result[key];

    if (existing === undefined) result[key] = value;
    else if (typeof existing === 'string') result[key] = [existing, value];
    else existing.push(value);
  }

  // One pass to bytes for "+" and "%XX": replace(/\+/g) costs ~10 ns per "+" on JavaScriptCore
  private static decode(text: string, hasPercent: boolean, hasPlus: boolean): string {
    if (!hasPlus) return QueryString.decodePercent(text);
    if (!hasPercent) return text.replaceAll('+', ' ');

    return QueryString.decodeBytes(text) ?? QueryString.decodePercent(text.replaceAll('+', ' '));
  }

  // Native decodeURIComponent is faster on JavaScriptCore than a JavaScript UTF-8 decoder
  private static decodePercent(text: string): string {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  }

  // decodeURIComponent after "+" to space, in one pass; undefined for long or non-ASCII text
  private static decodeBytes(text: string): string | undefined {
    const length = text.length;
    const bytes = QueryString.bytes;

    if (length > bytes.length) return undefined;

    let size = 0;

    for (let index = 0; index < length; index++) {
      const code = text.charCodeAt(index);

      if (code === 37) {
        const high = index + 2 < length ? QueryString.hexValue(text.charCodeAt(index + 1)) : -1;
        const low = high === -1 ? -1 : QueryString.hexValue(text.charCodeAt(index + 2));

        // A broken escape makes decodeURIComponent throw: the text stays, "+" as spaces
        if (low === -1) return text.replaceAll('+', ' ');

        bytes[size++] = (high << 4) | low;
        index += 2;
      } else if (code === 43) bytes[size++] = 32;
      else if (code < 128) bytes[size++] = code;
      else return undefined;
    }

    try {
      return QueryString.fatalDecoder.decode(bytes.subarray(0, size));
    } catch {
      return text.replaceAll('+', ' ');
    }
  }

  private static hexValue(code: number): number {
    if (code >= 48 && code <= 57) return code - 48;

    const lower = code | 32;

    return lower >= 97 && lower <= 102 ? lower - 87 : -1;
  }
}
