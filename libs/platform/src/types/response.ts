/** One header line, or one line per item. */
export type HeaderValue = string | number | readonly string[];

/** Bytes a response can carry as they are. */
export type BinaryBody = NodeJS.ArrayBufferView | ArrayBuffer;

/** The short text a redirect carries for clients that do not follow it. */
export interface RedirectNoteContent {
  readonly contentType: string;
  readonly body: string;
}

/** One entry of an Accept header. */
export interface AcceptRange {
  readonly type: string;
  readonly quality: number;
  readonly order: number;
}

/** A media type we can send, with the Accept entry that fits it best. */
export interface AcceptedType extends AcceptRange {
  readonly specificity: number;
}
