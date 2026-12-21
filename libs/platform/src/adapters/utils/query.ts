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

import type { ParsedQuery } from '../../types/query.ts';

/** Query strings parsed as NodeAdapter does by default: flat, without a prototype. */
export abstract class QueryString {
  // Character codes the single pass looks for
  private static readonly ampersand = 38;
  private static readonly equalsSign = 61;
  private static readonly plus = 43;
  private static readonly percent = 37;

  private static readonly plusPattern = /\+/g;
  private static readonly space = ' ';

  /** req.query of a request: a plain {} without a query, as NodeAdapter gives, else parse(). */
  public static parseRequestQuery(query: string): Record<string, unknown> {
    return query.length === 0 ? {} : QueryString.parse(query);
  }

  /** Parses "a=1&a=2&b" into { a: ['1', '2'], b: '' } in one pass (fast-querystring's algorithm). */
  public static parse(input: string): ParsedQuery {
    const result: ParsedQuery = Object.create(null);
    const { ampersand, equalsSign, plus, percent } = QueryString;
    let pairStart = -1;
    let equalsAt = -1;
    let keyHasPercent = false;
    let valueHasPercent = false;
    let keyHasPlus = false;
    let valueHasPlus = false;

    for (let index = 0; index <= input.length; index++) {
      // The end of the text closes the last pair like an "&"
      const code = index === input.length ? ampersand : input.charCodeAt(index);
      const inValue = equalsAt > pairStart;

      if (code === ampersand) {
        QueryString.addPair(
          result,
          input,
          pairStart,
          equalsAt,
          index,
          keyHasPercent,
          valueHasPercent,
          keyHasPlus,
          valueHasPlus,
        );

        pairStart = index;
        equalsAt = index;
        keyHasPercent = false;
        valueHasPercent = false;
        keyHasPlus = false;
        valueHasPlus = false;
      } else if (code === equalsSign) {
        // A second "=" belongs to the value; it is decoded like fast-querystring does
        if (inValue) valueHasPercent = true;
        else equalsAt = index;
      } else if (code === plus) {
        if (inValue) valueHasPlus = true;
        else keyHasPlus = true;
      } else if (code === percent) {
        if (inValue) valueHasPercent = true;
        else keyHasPercent = true;
      }
    }

    return result;
  }

  // oxlint-disable-next-line max-params -- the flags of one pair, passed without allocating an object per pair
  private static addPair(
    result: ParsedQuery,
    input: string,
    pairStart: number,
    equalsAt: number,
    pairEnd: number,
    keyHasPercent: boolean,
    valueHasPercent: boolean,
    keyHasPlus: boolean,
    valueHasPlus: boolean,
  ): void {
    const hasValue = equalsAt > pairStart;
    const rawKey = input.slice(pairStart + 1, hasValue ? equalsAt : pairEnd);

    if (!hasValue && rawKey.length === 0) return;

    const key = QueryString.decode(rawKey, keyHasPercent, keyHasPlus);

    const value = hasValue
      ? QueryString.decode(input.slice(equalsAt + 1, pairEnd), valueHasPercent, valueHasPlus)
      : '';

    const existing = result[key];

    if (existing === undefined) {
      result[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      result[key] = [existing, value];
    }
  }

  // Native decodeURIComponent is faster on JavaScriptCore than a JavaScript UTF-8 decoder
  private static decode(text: string, hasPercent: boolean, hasPlus: boolean): string {
    const spaced = hasPlus ? text.replace(QueryString.plusPattern, QueryString.space) : text;

    if (!hasPercent) return spaced;

    try {
      return decodeURIComponent(spaced);
    } catch {
      return spaced;
    }
  }
}
