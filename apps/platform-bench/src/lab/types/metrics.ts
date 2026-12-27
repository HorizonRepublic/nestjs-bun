/** How a number is shown and which way is better. */
export interface MetricInfo {
  readonly key: string;
  readonly label: string;
  readonly digits: number;
  readonly isHigherBetter: boolean;

  /** The smallest change, as a part, that is worth a word. */
  readonly smallestChange: number;
}
