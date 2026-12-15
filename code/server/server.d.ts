// Auto-generated from [decl]enge:server — do not edit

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

/** The headers of a request, with `:method` and `:path`; or extra headers of a response. */
export type Headers = {
  [key: string]: string | undefined;
};
