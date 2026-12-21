/** One benchmark in the base and in the pull request, in ns; undefined where missing. */
export interface ComparedRow {
  file: string;
  name: string;
  baseJitNs: number | undefined;
  headJitNs: number | undefined;
  baseAotNs: number | undefined;
  headAotNs: number | undefined;
  regressed: boolean;
}
