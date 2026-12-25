// Auto-generated from [decl]enge:server — do not edit

import type { DecodedUrl } from '../../../mdlr-dev/core/router-url.d.js';
import type { RouteHandler } from '../../../mdlr-dev/core/router.d.js';

/** The HTTP/2 stream of a request, as the server answers on it (node's ServerHttp2Stream). */
export type Stream = {
  respond: (headers: object, options?: object) => void;
  respondWithFile: (file: string, headers: object, options?: object) => void;
  end: (data?: Uint8Array) => void;
  close: () => void;
  headersSent: boolean;
  destroyed: boolean;
  closed: boolean;
  [key: string]: unknown;
};

/** Where routes are registered: the server's `Router` of `core:router`. */
export type Routes = {
  get: (path: string, handler: RouteHandler<ServerContext>) => void;
  put: (path: string, handler: RouteHandler<ServerContext>) => void;
};

/** The headers of a request, with `:method` and `:path`; or extra headers of a response. */
export type Headers = {
  [key: string]: string | undefined;
};

/** What the server as a program is told on its command line. */
export type CliOptions = {
  port: number;
  /** The emulator's own files */
  docs: string;
  /** The games and BIOS images */
  games: string;
  /** Where the saves are kept */
  cloud: string;
  /** Whether it serves plain HTTP, and not HTTPS */
  http: boolean;
  /** The file of the certificate's key */
  key: string;
  /** The certificate's */
  cert: string;
  /** Whether the certificate is the server's to make */
  own: boolean;
};

/** What `createRouter` gives: always one answer to a request. */
export type ServerRouter = {
  match: (descriptor: DecodedUrl, stream: Stream, headers: Headers) => (() => Promise<void>)[];
};

/** A port to open, as Node's http and https servers are. */
export type Listener = {
  listen: (port: number, host: string, listening: () => void) => unknown;
  once: (event: string, handler: (error: Error) => void) => unknown;
  close: (closed: () => void) => unknown;
  address: () => { port: number };
};
