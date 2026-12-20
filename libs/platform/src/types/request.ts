import type { BunServer } from './route.ts';

/** Request headers by lower-case name, as `Headers#toJSON()` returns them. */
export type RequestHeaders = ReturnType<Headers['toJSON']>;

/** The part of the server a request needs to report the client address. */
export type ClientAddressLookup = Pick<BunServer, 'requestIP'>;
