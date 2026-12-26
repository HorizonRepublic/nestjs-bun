/** What the spec asks the worker for: to start on an adapter, or to send what it still holds. */
export type SentryCommand = { readonly adapter: string } | 'flush';

/** What the worker tells: where it listens, that it holds nothing more, or what goes to Sentry. */
export type SentryMessage = { readonly origin: string } | { readonly envelope: string } | 'flushed';

/** The parts of an event the specs look at. */
export interface SentryEvent {
  readonly transaction: string;
  readonly user?: { readonly id?: string };
  readonly tags?: Record<string, string>;
  readonly breadcrumbs?: readonly { readonly message?: string }[];
  readonly exception: { readonly values: readonly { readonly value: string }[] };
  readonly request: {
    readonly method: string;
    readonly url: string;
    readonly data?: string;
    readonly query_string?: string;
    readonly headers: Record<string, string>;
  };
}

/** The parts of a span the specs look at; a segment is the span of a whole request. */
export interface SentrySpan {
  readonly name: string;
  readonly is_segment: boolean;
  readonly trace_id: string;
  readonly parent_span_id?: string;
}
