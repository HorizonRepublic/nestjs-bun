import type { BunServer } from './route.ts';

/** Request headers by lower-case name, as `Headers#toJSON()` returns them. */
export type RequestHeaders = ReturnType<Headers['toJSON']>;

/** The part of the server a request needs. */
export type RequestServer = Pick<BunServer, 'requestIP' | 'timeout' | 'protocol'>;
