/** The committed list of conformance cases BunAdapter passes. */
export interface ConformanceBaselineFile {
  /** Upstream tag of the suite the list was taken from. */
  tag: string;
  passing: string[];

  /** Cases about Express or Fastify, which fail on NodeAdapter too. */
  failingOnControl: string[];
}

/** How a run differs from the baseline. */
export interface BaselineDiff {
  /** Cases in the baseline that no longer pass, or no longer run. */
  regressed: string[];

  /** Cases that pass now but are not in the baseline yet. */
  newlyPassing: string[];
}
