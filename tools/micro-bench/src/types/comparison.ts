/** One benchmark in every run of the base and of the head; a side without it has no runs. */
export interface ComparedRow {
  file: string;
  name: string;
  baseNs: number[];
  headNs: number[];
  regressed: boolean;
}
