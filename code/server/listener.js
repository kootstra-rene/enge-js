/**
 * Serves `enge:server` without a monitor: every request of a port goes to its router, over HTTPS
 * or plain HTTP. Both are HTTP/1.1, so a device that takes no self-signed certificate, such as an
 * Xbox, gets the same over plain HTTP.
 */
mdlr('enge:server:listener', ({ include }) => {

  const http = include('[node]http');
  const https = include('[node]https');
  const { Http1Stream, toHeaders } = include('core:router:http1');
  const { decode } = include('core:router:url');
  const { sendText } = include('enge:server:files');
  include('[decl]enge:server');

  /**
   * What is read here of a request of node's `http` server (its `http.IncomingMessage`).
   * @typedef {object} NodeRequest
   * @property {{ remoteAddress?: string }} socket
   * @property {string} method
   * @property {string} url - Its path and query
   * @property {{ range?: string }} headers
   */

  /**
   * The path of a request as the router has it. The web app asks for its server at `/enge`, where
   * the monitor has it, and the pages in docs/ ask where they are: here both are the root.
   * @param {string} url - The request's path and query
   * @returns {string}
   */
  const routed = (url) => {
    const path = url.replace(/^\/enge(?=[/?]|$)/, '').replace(/^(?=\?|$)/, '/');
    return path.replace(/^\/(?=\?|$)/, '/index.html');
  };

  /**
   * @param {ServerRouter} router
   * @param {{ key: string, cert: string }|null} tls - Null for plain HTTP
   * @param {(line: string) => void} log - Told of every request
   * @returns {Listener}
   */
  const createListener = (router, tls, log) => {
    /** @param {NodeRequest} request @param {object} response - node's `http.ServerResponse`, handed to the stream */
    const answer = (request, response) => {
      const stream = new Http1Stream(request, response);
      const headers = toHeaders(request);
      log(`${request.socket.remoteAddress} ${request.method} ${request.url} Range=${request.headers.range ?? '-'}`);
      let route;
      try { [route] = router.match(decode(`http://localhost${routed(request.url)}`, true), stream, headers); }
      catch {
        sendText(stream, 400, 'Bad request');
        return;
      }
      route();
    };
    return tls ? https.createServer(tls, answer) : http.createServer(answer);
  };

  return { routed, createListener };
})
