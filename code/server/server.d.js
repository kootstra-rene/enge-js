/**
 * The shapes eNGE's server modules share: the HTTP/2 stream a request is answered on
 * (`Stream`) and the headers of a request or a response (`Headers`).
 */
mdlr('[decl]enge:server', ({ include }) => {

  include('[decl]core:router');

  /**
   * The HTTP/2 stream of a request, as the server answers on it (node's ServerHttp2Stream).
   * @typedef {{
   *   respond(headers: object, options?: object): void,
   *   respondWithFile(file: string, headers: object, options?: object): void,
   *   end(data?: Uint8Array): void,
   *   close(): void,
   *   headersSent: boolean,
   *   destroyed: boolean,
   *   closed: boolean, ...
   * }} Stream
   */

  /**
   * Where routes are registered: the server's `Router` of `core:router`.
   * @typedef {object} Routes
   * @property {(path: string, handler: RouteHandler) => void} get
   * @property {(path: string, handler: RouteHandler) => void} put
   */

  /**
   * The headers of a request, with `:method` and `:path`; or extra headers of a response.
   * @typedef {Object<string, string|undefined>} Headers
   */

});
