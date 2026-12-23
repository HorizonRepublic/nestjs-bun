import { isBoxedPrimitive, isDate } from 'node:util/types';

/** Which properties of an object, or of the objects of a list, lead to dates. */
interface DatePlan {
  /** Those with a date, or with nothing where another object of the list may have one. */
  readonly names: readonly string[];
  readonly nested: readonly (readonly [name: string, plan: DatePlan])[];
}

interface FoundDates extends DatePlan {
  readonly names: string[];
  readonly nested: [name: string, plan: DatePlan][];
}

/** Prepares the value of an answer for JSON; the text stays the same to the byte. */
export abstract class JsonDates {
  private static readonly maxDepth = 4;

  // Each is looked for in every object of a list, which a client may have sent
  private static readonly maxNames = 32;

  // An application may have its own, set before or after this file is loaded
  private static readonly native = JsonDates.readMethods(new Date(0));
  private static readonly isNative = JsonDates.isBuiltIn(JsonDates.native[0], 'toJSON');

  /** The value itself where there is nothing to do; what is given is never changed. */
  public static write(value: unknown): unknown {
    if (!JsonDates.isNative || typeof value !== 'object' || value === null) return value;

    const plan = JsonDates.plan(value, 0);

    return plan === null ? value : JsonDates.apply(value, plan);
  }

  private static plan(value: object, depth: number): DatePlan | null {
    if (JsonDates.hasOwnJson(value)) return null;
    if (!Array.isArray(value)) return JsonDates.planObject(value, depth, false);

    const first: unknown = value[0];

    // A list of lists, or of plain values, is left as it is
    return JsonDates.isObject(first) && !Array.isArray(first) && !JsonDates.hasOwnJson(first)
      ? JsonDates.planObject(first, depth, value.length > 1)
      : null;
  }

  private static planObject(value: object, depth: number, isList: boolean): DatePlan | null {
    let found: FoundDates | null = null;
    let isNeeded = isList;

    for (const name of Object.keys(value)) {
      const item: unknown = Reflect.get(value, name);

      if (typeof item !== 'object' && item !== undefined) continue;

      const inner = JsonDates.planItem(item, depth);

      if (inner === null) continue;

      found ??= { names: [], nested: [] };
      isNeeded ||= inner !== undefined || item instanceof Date;

      if (JsonDates.addFound(found, name, inner) >= JsonDates.maxNames) break;
    }

    return isNeeded ? found : null;
  }

  private static addFound(
    { names, nested }: FoundDates,
    name: string,
    inner: DatePlan | undefined,
  ): number {
    if (inner === undefined) names.push(name);
    else nested.push([name, inner]);

    return names.length + nested.length;
  }

  /** Undefined for a date, or for nothing where others may have one; null for all without dates. */
  private static planItem(
    item: object | null | undefined,
    depth: number,
  ): DatePlan | null | undefined {
    if (item === null || item === undefined || item instanceof Date) return undefined;

    return depth < JsonDates.maxDepth ? JsonDates.plan(item, depth + 1) : null;
  }

  private static apply(value: unknown, plan: DatePlan): unknown {
    if (!Array.isArray(value)) return JsonDates.applyToObject(value, plan);

    let written: unknown[] | null = null;

    for (let index = 0; index < value.length; index++) {
      const item: unknown = value[index];
      const next = JsonDates.applyToObject(item, plan);

      if (written !== null) written.push(next);
      else if (next !== item) {
        // Its own toJSON() has to see its own dates
        if (JsonDates.hasOwnJson(value)) return value;

        written = JsonDates.copyStart(value, index);
        written.push(next);
      }
    }

    return written ?? value;
  }

  // By index, as JSON reads it, whatever iterator it has
  private static copyStart(value: readonly unknown[], end: number): unknown[] {
    const start: unknown[] = [];

    for (let index = 0; index < end; index++) start.push(value[index]);

    return start;
  }

  private static applyToObject(value: unknown, { names, nested }: DatePlan): unknown {
    if (!JsonDates.isObject(value) || !JsonDates.canCopy(value)) return value;

    const written = JsonDates.applyNames(value, names);

    return JsonDates.applyNested(value, written, nested) ?? value;
  }

  private static applyNames(
    value: Record<string, unknown>,
    names: DatePlan['names'],
  ): Record<string, unknown> | null {
    let written: Record<string, unknown> | null = null;

    for (const name of names) {
      if (!Object.hasOwn(value, name)) continue;

      const item = value[name];

      if (item instanceof Date && JsonDates.isPlain(item)) {
        written = JsonDates.replace(value, written, name, JsonDates.format(item));
      }
    }

    return written;
  }

  private static applyNested(
    value: Record<string, unknown>,
    before: Record<string, unknown> | null,
    nested: DatePlan['nested'],
  ): Record<string, unknown> | null {
    let written = before;

    for (const [name, plan] of nested) {
      if (!Object.hasOwn(value, name)) continue;

      const item = value[name];
      const next = JsonDates.apply(item, plan);

      if (next !== item) written = JsonDates.replace(value, written, name, next);
    }

    return written;
  }

  // JSON writes a boxed value as what it holds, whatever properties it has
  private static isBoxed(value: object): boolean {
    return Object.getPrototypeOf(value) !== Object.prototype && isBoxedPrimitive(value);
  }

  private static canCopy(value: object): boolean {
    return !Array.isArray(value) && !JsonDates.hasOwnJson(value) && !JsonDates.isBoxed(value);
  }

  private static replace(
    value: Record<string, unknown>,
    written: Record<string, unknown> | null,
    name: string,
    next: unknown,
  ): Record<string, unknown> | null {
    const copy = written ?? { ...value };

    // A copy has only what JSON shows, without hidden properties
    if (Object.hasOwn(copy, name)) copy[name] = next;

    return copy;
  }

  // An invalid date is null in JSON
  private static format(date: Date): string | null {
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  private static isPlain(date: Date): boolean {
    if (Object.getPrototypeOf(date) !== Date.prototype || !isDate(date)) return false;

    const [toJson, toIsoString, getTime, valueOf, toPrimitive] = JsonDates.native;

    return (
      Reflect.get(date, 'toJSON') === toJson &&
      Reflect.get(date, 'toISOString') === toIsoString &&
      Reflect.get(date, 'getTime') === getTime &&
      Reflect.get(date, 'valueOf') === valueOf &&
      Reflect.get(date, Symbol.toPrimitive) === toPrimitive
    );
  }

  /** All that JSON asks a date for. */
  private static readMethods(date: Date): readonly unknown[] {
    return ['toJSON', 'toISOString', 'getTime', 'valueOf', Symbol.toPrimitive].map(
      (name): unknown => Reflect.get(date, name),
    );
  }

  private static isBuiltIn(method: unknown, name: string): boolean {
    const text = Function.prototype.toString.call(method).replaceAll(/\s+/g, ' ');

    return text === `function ${name}() { [native code] }`;
  }

  private static hasOwnJson(value: object): boolean {
    return 'toJSON' in value && typeof value.toJSON === 'function';
  }

  private static isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }
}
