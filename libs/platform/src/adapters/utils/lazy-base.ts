/** Base classes whose own constructor does not run for every object. */
export abstract class LazyBase {
  /**
   * An empty class with the prototype of the given one.
   *
   * Why: setting up Node's emitters and streams costs a request more than the rest of our objects.
   */
  public static skipConstructor<Base extends object>(base: Base & { prototype: object }): Base {
    // oxlint-disable-next-line typescript/no-extraneous-class -- only its prototype matters
    class Skipped {}

    Object.setPrototypeOf(Skipped.prototype, base.prototype);

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the prototype has its methods
    return Skipped as unknown as Base;
  }
}
