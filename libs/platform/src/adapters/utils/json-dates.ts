import { isBoxedPrimitive, isDate } from 'node:util/types';

/** Which properties of an object, or of the objects of a list, lead to dates. */
interface DatePlan {
  /** Those with a date, and those with nothing, where another object of the list may have one. */
  readonly names: readonly string[];
  readonly nested: readonly (readonly [name: string, plan: DatePlan])[];
}

interface FoundDates extends DatePlan {
  readonly names: string[];
  readonly nested: [name: string, plan: DatePlan][];
}

/**
 * Prepares the value of an answer for JSON; the text stays the same to the byte,
 * unless a toJSON() changes what stands beside it.
 */
export abstract class JsonDates {
  private static readonly maxDepth = 4;

  // Properties that may lead to a date; a client may have sent thousands
  private static readonly maxNames = 64;

  // A client may send a list whose first object has far more than any row
  private static readonly maxColumns = 512;

  // The same for a whole answer: objects may lead to each other in many ways
  private static readonly maxLooks = 1024;
  private static looks = 0;

  /** All that JSON asks a date for. */
  private static readonly methods = ['toJSON', 'toISOString', 'valueOf', Symbol.toPrimitive];

  // An application may have its own, set before or after this file is loaded
  private static readonly native = JsonDates.readMethods(new Date(0));
  private static readonly isNative = JsonDates.native.every((method, index) =>
    JsonDates.isBuiltIn(method, JsonDates.methods[index]),
  );

  // Faster than a descriptor, which is an object of its own
  private static readonly findGetter: (this: object, name: string) => unknown = Reflect.get(
    Object.prototype,
    '__lookupGetter__',
  );

  /** What JSON gives the same text for; what is given is never changed. */
  public static write(value: unknown): unknown {
    if (!JsonDates.isNative || !JsonDates.isObject(value)) return value;

    // Not read, as it may be a getter
    if ('toJSON' in value || JsonDates.hasOwnJson(Object.prototype)) return value;

    JsonDates.looks = 0;

    return JsonDates.writeItem(value, 0);
  }

  private static writeItem(value: object, depth: number): unknown {
    if (!Array.isArray(value)) return JsonDates.writeObject(value, depth);

    const plan = JsonDates.plan(value, depth);

    return plan === null ? value : JsonDates.apply(value, plan);
  }

  // The copy goes to JSON even without dates: reading the value again would run its getters twice
  private static writeObject(value: object, depth: number): object {
    if (!JsonDates.canCopy(value)) return value;

    const names = Object.keys(value);

    if (names.length > JsonDates.maxNames) return value;

    const copy: Record<string, unknown> = { ...value };

    for (const name of names) {
      const item = copy[name];

      if (!JsonDates.isObject(item)) continue;
      if (JsonDates.isEnough()) break;

      if (item instanceof Date) copy[name] = JsonDates.writeDate(item);
      else if (depth < JsonDates.maxDepth) copy[name] = JsonDates.writeItem(item, depth + 1);
    }

    return copy;
  }

  private static plan(value: object, depth: number): DatePlan | null {
    if (!JsonDates.canLook(value)) return null;
    if (!Array.isArray(value)) return JsonDates.planObject(value, depth);

    const first: unknown = value[0];

    // A list of lists, or of plain values, is left as it is
    return JsonDates.isObject(first) && !Array.isArray(first) && JsonDates.canLook(first)
      ? JsonDates.planObject(first, depth)
      : null;
  }

  // Only for a real date: what a client sent holds none, and must not cost more than JSON
  private static planObject(value: object, depth: number): DatePlan | null {
    let found: FoundDates | null = null;
    let isNeeded = false;
    let count = 0;

    for (const name of Object.keys(value)) {
      const item: unknown = Reflect.get(value, name);

      if (!JsonDates.mayLead(item)) continue;
      if (JsonDates.isEnough(++count)) break;

      const inner = JsonDates.planItem(item, depth);

      if (inner === null) continue;

      found ??= { names: [], nested: [] };
      isNeeded ||= inner !== undefined || item instanceof Date;

      if (inner === undefined) found.names.push(name);
      else found.nested.push([name, inner]);
    }

    return isNeeded ? found : null;
  }

  private static isEnough(count = 0): boolean {
    JsonDates.looks += 1;

    return count > JsonDates.maxNames || JsonDates.looks > JsonDates.maxLooks;
  }

  // Asks for the getters without running them; those of a list are none anybody has
  private static canLook(value: object): boolean {
    if (JsonDates.isClosed(value)) return false;
    if (Array.isArray(value)) return true;

    const names = Object.keys(value);

    if (names.length > JsonDates.maxColumns) return false;

    for (const name of names) {
      if (JsonDates.findGetter.call(value, name) !== undefined) return false;
    }

    return true;
  }

  // Nothing may be a date in another object of the list
  private static mayLead(item: unknown): item is object | null | undefined {
    return typeof item === 'object' || item === undefined;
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

    // Its own toJSON() has to see its own dates
    if (JsonDates.hasOwnJson(value)) return value;

    const written: unknown[] = [];

    // By index, as JSON reads it, whatever iterator it has
    for (let index = 0; index < value.length; index++) {
      written.push(JsonDates.applyToObject(value[index], plan));
    }

    return written;
  }

  // Looks in a copy, which has only what JSON shows and has asked each getter once
  private static applyToObject(value: unknown, { names, nested }: DatePlan): unknown {
    if (!JsonDates.isObject(value) || !JsonDates.canCopy(value)) return value;

    const copy = { ...value };

    for (const name of names) {
      const item = Object.hasOwn(copy, name) ? copy[name] : null;

      if (item instanceof Date) copy[name] = JsonDates.writeDate(item);
    }

    for (const [name, plan] of nested) {
      if (Object.hasOwn(copy, name)) copy[name] = JsonDates.apply(copy[name], plan);
    }

    return copy;
  }

  // JSON does not read the properties of these
  private static isClosed(value: object): boolean {
    return (
      JsonDates.hasOwnJson(value) ||
      isBoxedPrimitive(value) ||
      ('rawJSON' in value && JSON.isRawJSON(value))
    );
  }

  // A copy would read the getters of symbols
  private static canCopy(value: object): boolean {
    return (
      !Array.isArray(value) &&
      !JsonDates.isClosed(value) &&
      Object.getOwnPropertySymbols(value).length === 0
    );
  }

  // An invalid date is null in JSON; one that was changed is left to JSON
  private static writeDate(date: Date): Date | string | null {
    if (!JsonDates.isPlain(date)) return date;

    return Number.isNaN(date.valueOf()) ? null : date.toISOString();
  }

  private static isPlain(date: Date): boolean {
    if (Object.getPrototypeOf(date) !== Date.prototype || !isDate(date)) return false;

    const [toJson, toIsoString, valueOf, toPrimitive] = JsonDates.native;

    return (
      Reflect.get(date, 'toJSON') === toJson &&
      Reflect.get(date, 'toISOString') === toIsoString &&
      Reflect.get(date, 'valueOf') === valueOf &&
      Reflect.get(date, Symbol.toPrimitive) === toPrimitive
    );
  }

  private static readMethods(date: Date): readonly unknown[] {
    return JsonDates.methods.map((name): unknown => Reflect.get(date, name));
  }

  private static isBuiltIn(method: unknown, name: string | symbol | undefined): boolean {
    const label = typeof name === 'symbol' ? `[${name.description}]` : name;
    const text = Function.prototype.toString.call(method).replaceAll(/\s+/g, ' ');

    return text === `function ${label}() { [native code] }`;
  }

  private static hasOwnJson(value: object): boolean {
    return typeof Reflect.get(value, 'toJSON') === 'function';
  }

  private static isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }
}
