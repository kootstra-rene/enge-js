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
   * @property {(path: string, handler: RouteHandler<ServerContext>) => void} get
   * @property {(path: string, handler: RouteHandler<ServerContext>) => void} put
   */

  /**
   * The headers of a request, with `:method` and `:path`; or extra headers of a response.
   * @typedef {Object<string, string|undefined>} Headers
   */

  /**
   * What the server as a program is told on its command line.
   * @typedef {object} CliOptions
   * @property {number} port
   * @property {string} docs - The emulator's own files
   * @property {string} games - The games and BIOS images
   * @property {string} cloud - Where the saves are kept
   * @property {boolean} http - Whether it serves plain HTTP, and not HTTPS
   * @property {string} key - The file of the certificate's key
   * @property {string} cert - The certificate's
   * @property {boolean} own - Whether the certificate is the server's to make
   */

  /**
   * What `createRouter` gives: always one answer to a request.
   * @typedef {{ match: (descriptor: DecodedUrl, stream: Stream, headers: Headers) => Array<() => Promise<void>> }} ServerRouter
   */

  /**
   * A port to open, as Node's http and https servers are.
   * @typedef {object} Listener
   * @property {(port: number, host: string, listening: () => void) => unknown} listen
   * @property {(event: string, handler: (error: Error) => void) => unknown} once
   * @property {(closed: () => void) => unknown} close
   * @property {() => { port: number }} address
   */

});
