/** An upstream file changed so that a patch no longer finds the code it replaces. */
export class PatchAnchorMissingError extends Error {
  public override readonly name = 'PatchAnchorMissingError';

  public constructor(path: string, anchor: string) {
    super(
      `${path} no longer contains "${anchor}"; update the patch in tools/nest-conformance for the new upstream code.`,
    );
  }
}
