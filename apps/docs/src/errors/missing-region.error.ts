/** A page asks for a part of an example that the file does not mark. */
export class MissingRegionError extends Error {
  public override readonly name = 'MissingRegionError';

  public constructor(file: string, region: string) {
    super(
      `${file} has no region "${region}": mark it with "// #region ${region}" and "// #endregion"`,
    );
  }
}
