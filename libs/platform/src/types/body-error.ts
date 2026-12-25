/** What the "body-parser" package adds to its errors, as far as it is known here. */
export interface BodyErrorDetails {
  readonly limit?: number;
  readonly length?: number;
  readonly expected?: number;
  readonly received?: number;
  readonly charset?: string;
  readonly encoding?: string;
  readonly code?: string;
}

export interface BodyErrorOptions extends ErrorOptions {
  readonly type?: string;
  readonly details?: BodyErrorDetails;
}
